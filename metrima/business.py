"""Business: προμηθευτές, τιμολόγια ανά είδος, πληρωμές, υπόλοιπα, ιστορικό τιμών,
κοστολόγιο προϊόντων με ειδοποίηση όταν ακριβαίνει ένα υλικό, χρήστες με PIN."""

from __future__ import annotations

import hashlib
import secrets
from dataclasses import dataclass

from .core import parse_date
from .money import fmt, to_cents, to_number, unit_base


# ---------- Προμηθευτές & είδη ----------

def supplier_id(conn, name: str, create: bool = True) -> int:
    row = conn.execute("SELECT id FROM suppliers WHERE name=?", (name.strip(),)).fetchone()
    if row:
        return row["id"]
    if not create:
        raise KeyError(f"Δεν υπάρχει προμηθευτής: {name}")
    return conn.execute("INSERT INTO suppliers(name) VALUES(?)", (name.strip(),)).lastrowid


def item_id(conn, name: str, unit: str | None = None, create: bool = True) -> int:
    row = conn.execute("SELECT id, base_unit FROM items WHERE name=?", (name.strip(),)).fetchone()
    if row:
        if unit and unit_base(unit)[0] != row["base_unit"]:
            raise ValueError(f"Το είδος «{name}» μετριέται σε {row['base_unit']}, όχι σε {unit}")
        return row["id"]
    if not create:
        raise KeyError(f"Δεν υπάρχει είδος: {name}")
    base = unit_base(unit or "pcs")[0]
    return conn.execute("INSERT INTO items(name,base_unit) VALUES(?,?)", (name.strip(), base)).lastrowid


# ---------- Τιμολόγια ----------

@dataclass
class Line:
    item: str
    qty: float
    unit: str
    unit_price: float     # € χωρίς ΦΠΑ ανά μονάδα
    vat_rate: float = 13

    @classmethod
    def parse(cls, spec: str) -> "Line":
        """'Καφές espresso;5;kg;21,50;24'  (είδος;ποσότητα;μονάδα;τιμή μονάδας χωρίς ΦΠΑ;ΦΠΑ%)"""
        parts = [p.strip() for p in spec.split(";")]
        if len(parts) < 4:
            raise ValueError(f"Γραμμή τιμολογίου: είδος;ποσότητα;μονάδα;τιμή[;ΦΠΑ] — δόθηκε {spec!r}")
        vat = to_number(parts[4]) if len(parts) > 4 and parts[4] else 13
        return cls(parts[0], to_number(parts[1]), parts[2], to_number(parts[3]), vat)


def add_invoice(conn, supplier: str, lines: list[Line] | None = None, date=None, number=None,
                kind: str = "invoice", net=None, vat=None, note=None) -> dict:
    """Περνάει τιμολόγιο (ανά είδος ή μόνο με σύνολα). Επιστρέφει και τις ειδοποιήσεις κόστους."""
    sid = supplier_id(conn, supplier)
    date = parse_date(date)
    lines = lines or []
    if lines:
        net_c = sum(round(l.qty * l.unit_price * 100) for l in lines)
        vat_c = sum(round(l.qty * l.unit_price * 100 * l.vat_rate / 100) for l in lines)
    else:
        net_c, vat_c = to_cents(net), to_cents(vat)
    inv = conn.execute("INSERT INTO invoices(supplier_id,date,number,kind,net,vat,note) VALUES(?,?,?,?,?,?,?)",
                       (sid, date, number, kind, net_c, vat_c, note)).lastrowid
    for l in lines:
        iid = item_id(conn, l.item, l.unit)
        _, factor = unit_base(l.unit)
        conn.execute("INSERT INTO invoice_lines(invoice_id,item_id,qty,unit,unit_price,vat_rate,price_per_base) "
                     "VALUES(?,?,?,?,?,?,?)",
                     (inv, iid, l.qty, l.unit, to_cents(l.unit_price), l.vat_rate,
                      l.unit_price * 100 / factor))
    conn.commit()
    alerts = refresh_costs(conn) if lines and kind == "invoice" else []
    return {"invoice_id": inv, "net": net_c, "vat": vat_c, "total": net_c + vat_c, "alerts": alerts}


def add_payment(conn, supplier: str, amount, date=None, note=None) -> int:
    sid = supplier_id(conn, supplier, create=False)
    pid = conn.execute("INSERT INTO payments(supplier_id,date,amount,note) VALUES(?,?,?,?)",
                       (sid, parse_date(date), to_cents(amount), note)).lastrowid
    conn.commit()
    return pid


def balances(conn) -> list[dict]:
    rows = conn.execute("""
        SELECT s.id, s.name,
          COALESCE((SELECT SUM(net+vat) FROM invoices WHERE supplier_id=s.id AND kind='invoice'),0) AS invoiced,
          COALESCE((SELECT SUM(net+vat) FROM invoices WHERE supplier_id=s.id AND kind='credit'),0) AS credited,
          COALESCE((SELECT SUM(amount) FROM payments WHERE supplier_id=s.id),0) AS paid
        FROM suppliers s ORDER BY s.name""").fetchall()
    return [{**dict(r), "balance": r["invoiced"] - r["credited"] - r["paid"]} for r in rows]


# ---------- Τιμές ειδών ----------

def price_history(conn, item: str) -> list[dict]:
    iid = item_id(conn, item, create=False)
    rows = conn.execute("""
        SELECT i.date, s.name AS supplier, l.qty, l.unit, l.unit_price, l.price_per_base
        FROM invoice_lines l JOIN invoices i ON i.id=l.invoice_id JOIN suppliers s ON s.id=i.supplier_id
        WHERE l.item_id=? AND i.kind='invoice' ORDER BY i.date, l.id""", (iid,)).fetchall()
    return [dict(r) for r in rows]


def supplier_comparison(conn, item: str) -> list[dict]:
    """Τελευταία τιμή του ίδιου είδους σε κάθε προμηθευτή, φθηνότερος πρώτος."""
    hist = price_history(conn, item)
    last: dict[str, dict] = {}
    for h in hist:
        last[h["supplier"]] = h
    return sorted(last.values(), key=lambda h: h["price_per_base"])


def latest_price_per_base(conn, iid: int) -> float | None:
    row = conn.execute("""
        SELECT l.price_per_base FROM invoice_lines l JOIN invoices i ON i.id=l.invoice_id
        WHERE l.item_id=? AND i.kind='invoice' ORDER BY i.date DESC, l.id DESC LIMIT 1""", (iid,)).fetchone()
    return row["price_per_base"] if row else None


def set_item_price(conn, item: str, price, per_qty: float = 1, unit: str = "kg",
                   supplier: str = "Χειροκίνητη τιμή", date=None) -> dict:
    """Για όποιον δεν περνάει τιμολόγια: ορίζει τιμή είδους ως 'τιμολόγιο' μίας γραμμής."""
    unit_price = to_number(price) / (per_qty or 1)
    return add_invoice(conn, supplier, [Line(item, per_qty, unit, unit_price, 0)], date=date,
                       note="χειροκίνητη τιμή")


# ---------- Κοστολόγιο προϊόντων ----------

def add_product(conn, name: str, price=0, vat_rate=13, portions=1) -> int:
    pid = conn.execute("INSERT INTO products(name,price,vat_rate,portions) VALUES(?,?,?,?) "
                       "ON CONFLICT(name) DO UPDATE SET price=excluded.price, vat_rate=excluded.vat_rate, "
                       "portions=excluded.portions RETURNING id",
                       (name.strip(), to_cents(price), to_number(vat_rate), to_number(portions) or 1)
                       ).fetchone()[0]
    conn.commit()
    return pid


def product_id(conn, name: str) -> int:
    row = conn.execute("SELECT id FROM products WHERE name=?", (name.strip(),)).fetchone()
    if not row:
        raise KeyError(f"Δεν υπάρχει προϊόν: {name}")
    return row["id"]


def set_recipe(conn, product: str, lines: list[tuple[str, float, str]]) -> None:
    """lines: [(είδος, ποσότητα, μονάδα)] για ΟΛΗ τη συνταγή."""
    pid = product_id(conn, product)
    conn.execute("DELETE FROM recipe_lines WHERE product_id=?", (pid,))
    for name, qty, unit in lines:
        iid = item_id(conn, name, unit)
        conn.execute("INSERT INTO recipe_lines(product_id,item_id,qty,unit) VALUES(?,?,?,?)",
                     (pid, iid, qty, unit))
    conn.commit()
    refresh_costs(conn, alert=False)


def set_price(conn, product: str, price) -> None:
    conn.execute("UPDATE products SET price=? WHERE id=?", (to_cents(price), product_id(conn, product)))
    conn.commit()


def product_cost(conn, pid: int) -> dict:
    p = conn.execute("SELECT * FROM products WHERE id=?", (pid,)).fetchone()
    lines, total, missing = [], 0.0, []
    for r in conn.execute("SELECT r.*, it.name, it.base_unit FROM recipe_lines r JOIN items it ON it.id=r.item_id "
                          "WHERE r.product_id=?", (pid,)):
        ppb = latest_price_per_base(conn, r["item_id"])
        _, factor = unit_base(r["unit"])
        cost = ppb * r["qty"] * factor if ppb is not None else None
        if cost is None:
            missing.append(r["name"])
        else:
            total += cost
        lines.append({"item": r["name"], "qty": r["qty"], "unit": r["unit"], "cost": cost})
    portion = total / (p["portions"] or 1)
    price_net = p["price"] / (1 + p["vat_rate"] / 100) if p["price"] else None
    margin = (price_net - portion) / price_net if price_net else None
    return {"id": pid, "name": p["name"], "price": p["price"], "vat_rate": p["vat_rate"],
            "portions": p["portions"], "lines": lines, "missing_prices": missing,
            "portion_cost": portion, "price_net": price_net, "margin": margin,
            "food_cost": (portion / price_net) if price_net else None,
            "last_cost": p["last_cost"]}


def suggested_price(portion_cost: float, margin: float, vat_rate: float) -> float:
    """Τιμή με ΦΠΑ (λεπτά) που κρατά το περιθώριο, στρογγυλεμένη προς τα πάνω στα 10 λεπτά."""
    raw = portion_cost / (1 - margin) * (1 + vat_rate / 100)
    return float(-(-round(raw) // 10) * 10)


def refresh_costs(conn, alert: bool = True) -> list[dict]:
    """Ξαναϋπολογίζει κόστος μερίδας. Αν ανέβηκε, γράφει ειδοποίηση με πρόταση τιμής."""
    out = []
    for p in conn.execute("SELECT id FROM products").fetchall():
        c = product_cost(conn, p["id"])
        new, old = c["portion_cost"], c["last_cost"]
        if alert and old and new > old + 0.5 and c["price"]:
            change = (new - old) / old
            price_net = c["price"] / (1 + c["vat_rate"] / 100)
            old_margin = (price_net - old) / price_net
            sug = suggested_price(new, old_margin, c["vat_rate"]) if old_margin < 1 else None
            msg = (f"{c['name']}: το κόστος ανέβηκε από {fmt(old)} σε {fmt(new)} "
                   f"(+{change*100:.0f}%). Περιθώριο {c['margin']*100:.0f}% (ήταν {old_margin*100:.0f}%)."
                   + (f" Για να κρατήσεις το περιθώριο: {fmt(sug)}." if sug else ""))
            conn.execute("INSERT INTO alerts(product_id,old_cost,new_cost,message) VALUES(?,?,?,?)",
                         (c["id"], old, new, msg))
            out.append({"product": c["name"], "old_cost": old, "new_cost": new, "change": change,
                        "margin": c["margin"], "old_margin": old_margin, "suggested_price": sug,
                        "message": msg})
        conn.execute("UPDATE products SET last_cost=? WHERE id=?", (new, c["id"]))
    conn.commit()
    return out


def list_alerts(conn, unseen_only: bool = True, mark_seen: bool = False) -> list[dict]:
    q = "SELECT * FROM alerts" + (" WHERE seen=0" if unseen_only else "") + " ORDER BY id DESC"
    rows = [dict(r) for r in conn.execute(q)]
    if mark_seen:
        conn.execute("UPDATE alerts SET seen=1")
        conn.commit()
    return rows


def costing_table(conn, below_margin: float | None = None) -> list[dict]:
    rows = [product_cost(conn, p["id"]) for p in conn.execute("SELECT id FROM products ORDER BY name")]
    if below_margin is not None:
        rows = [r for r in rows if r["margin"] is not None and r["margin"] < below_margin]
    return rows


# ---------- Χρήστες με PIN ----------

def _hash(pin: str, salt: str) -> str:
    return hashlib.pbkdf2_hmac("sha256", pin.encode(), bytes.fromhex(salt), 200_000).hex()


def add_user(conn, name: str, pin: str, role: str = "staff") -> int:
    if not (pin.isdigit() and 4 <= len(pin) <= 8):
        raise ValueError("Το PIN πρέπει να είναι 4-8 ψηφία")
    salt = secrets.token_hex(16)
    uid = conn.execute("INSERT INTO users(name,pin_hash,salt,role) VALUES(?,?,?,?)",
                       (name, _hash(pin, salt), salt, role)).lastrowid
    conn.commit()
    return uid


def verify_user(conn, name: str, pin: str) -> dict | None:
    row = conn.execute("SELECT * FROM users WHERE name=?", (name,)).fetchone()
    if row and secrets.compare_digest(row["pin_hash"], _hash(pin, row["salt"])):
        return {"id": row["id"], "name": row["name"], "role": row["role"]}
    return None
