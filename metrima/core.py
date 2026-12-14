"""Καταχωρήσεις: έσοδα, έξοδα, πάγια, στόχοι, εισαγωγή CSV."""

from __future__ import annotations

import csv
import datetime as dt
from pathlib import Path

from .money import to_cents, to_number


def parse_date(value: str | None) -> str:
    """'σήμερα', 'χθες', '2026-11-20', '20/11/2026', '20/11' -> YYYY-MM-DD"""
    today = dt.date.today()
    if not value or value.lower() in ("today", "σήμερα", "σημερα"):
        return today.isoformat()
    v = value.lower()
    if v in ("yesterday", "χθες", "χτες"):
        return (today - dt.timedelta(days=1)).isoformat()
    if v in ("προχθές", "προχθες"):
        return (today - dt.timedelta(days=2)).isoformat()
    if "/" in value or "." in value:
        parts = value.replace(".", "/").split("/")
        d, m = int(parts[0]), int(parts[1])
        y = int(parts[2]) if len(parts) > 2 and parts[2] else today.year
        if y < 100:
            y += 2000
        return dt.date(y, m, d).isoformat()
    return dt.date.fromisoformat(value).isoformat()


def month_bounds(ym: str) -> tuple[str, str]:
    y, m = map(int, ym.split("-"))
    start = dt.date(y, m, 1)
    end = dt.date(y + (m == 12), m % 12 + 1, 1)
    return start.isoformat(), end.isoformat()


def shift_month(ym: str, delta: int) -> str:
    y, m = map(int, ym.split("-"))
    idx = y * 12 + (m - 1) + delta
    return f"{idx // 12:04d}-{idx % 12 + 1:02d}"


def current_month() -> str:
    return dt.date.today().strftime("%Y-%m")


def days_in_month(ym: str) -> int:
    s, e = month_bounds(ym)
    return (dt.date.fromisoformat(e) - dt.date.fromisoformat(s)).days


# ---------- Έσοδα ----------

def add_income(conn, amount, source="Γενικά", date=None, vat_rate=0, tips=0, hours=0,
               customers=0, note=None, user=None) -> int:
    cur = conn.execute(
        "INSERT INTO income(date,source,amount,vat_rate,tips,hours,customers,note,user) "
        "VALUES(?,?,?,?,?,?,?,?,?)",
        (parse_date(date), source or "Γενικά", to_cents(amount), to_number(vat_rate),
         to_cents(tips), to_number(hours), int(to_number(customers)), note, user))
    conn.commit()
    return cur.lastrowid


def add_expense(conn, amount, category="Λοιπά", date=None, vat_rate=0, note=None,
                recurring_id=None, user=None) -> int:
    cur = conn.execute(
        "INSERT INTO expenses(date,category,amount,vat_rate,note,recurring_id,user) "
        "VALUES(?,?,?,?,?,?,?)",
        (parse_date(date), category or "Λοιπά", to_cents(amount), to_number(vat_rate), note,
         recurring_id, user))
    conn.commit()
    return cur.lastrowid


def delete_entry(conn, kind: str, entry_id: int) -> bool:
    table = {"income": "income", "expense": "expenses"}[kind]
    cur = conn.execute(f"DELETE FROM {table} WHERE id=?", (entry_id,))
    conn.commit()
    return cur.rowcount > 0


def list_entries(conn, start: str, end: str):
    inc = conn.execute("SELECT 'income' AS kind, * FROM income WHERE date>=? AND date<? "
                       "ORDER BY date, id", (start, end)).fetchall()
    exp = conn.execute("SELECT 'expense' AS kind, * FROM expenses WHERE date>=? AND date<? "
                       "ORDER BY date, id", (start, end)).fetchall()
    return [dict(r) for r in inc], [dict(r) for r in exp]


# ---------- Πάγια ----------

def add_recurring(conn, name, amount, category="Πάγια", day=1, vat_rate=0, start_month=None) -> int:
    cur = conn.execute(
        "INSERT INTO recurring(name,category,amount,vat_rate,day,start_month) VALUES(?,?,?,?,?,?)",
        (name, category, to_cents(amount), to_number(vat_rate), int(day), start_month or current_month()))
    conn.commit()
    return cur.lastrowid


def list_recurring(conn):
    return [dict(r) for r in conn.execute("SELECT * FROM recurring ORDER BY active DESC, name")]


def set_recurring_active(conn, rid: int, active: bool) -> None:
    conn.execute("UPDATE recurring SET active=? WHERE id=?", (int(active), rid))
    conn.commit()


def post_recurring(conn, today: dt.date | None = None) -> list[dict]:
    """Καταχωρεί όσα πάγια λείπουν, από τον μήνα έναρξης έως σήμερα (αν έχει έρθει η ημέρα τους)."""
    today = today or dt.date.today()
    posted = []
    for r in conn.execute("SELECT * FROM recurring WHERE active=1").fetchall():
        ym = r["start_month"]
        while ym <= today.strftime("%Y-%m"):
            day = min(r["day"], days_in_month(ym))
            date = f"{ym}-{day:02d}"
            if date <= today.isoformat():
                exists = conn.execute(
                    "SELECT 1 FROM expenses WHERE recurring_id=? AND substr(date,1,7)=?",
                    (r["id"], ym)).fetchone()
                if not exists:
                    conn.execute(
                        "INSERT INTO expenses(date,category,amount,vat_rate,note,recurring_id) "
                        "VALUES(?,?,?,?,?,?)",
                        (date, r["category"], r["amount"], r["vat_rate"], r["name"], r["id"]))
                    posted.append({"name": r["name"], "date": date, "amount": r["amount"]})
            ym = shift_month(ym, 1)
    conn.commit()
    return posted


# ---------- Στόχοι ----------

def set_goal(conn, amount, month: str | None = None) -> None:
    conn.execute("INSERT INTO goals(month,amount) VALUES(?,?) "
                 "ON CONFLICT(month) DO UPDATE SET amount=excluded.amount",
                 (month or "*", to_cents(amount)))
    conn.commit()


def get_goal(conn, month: str) -> int | None:
    row = conn.execute("SELECT amount FROM goals WHERE month=?", (month,)).fetchone() or \
        conn.execute("SELECT amount FROM goals WHERE month='*'").fetchone()
    return row["amount"] if row else None


# ---------- Εισαγωγή από CSV / Excel (αποθηκευμένο ως CSV) ----------

INCOME_COLS = {"date": ["date", "ημερομηνία", "ημερομηνια"],
               "amount": ["amount", "ποσό", "ποσο", "έσοδα", "εσοδα"],
               "source": ["source", "πηγή", "πηγη"],
               "tips": ["tips", "φιλοδωρήματα"],
               "hours": ["hours", "ώρες", "ωρες"],
               "customers": ["customers", "πελάτες", "πελατες", "παραγγελίες", "κούρσες"],
               "vat_rate": ["vat", "φπα", "ΦΠΑ"]}
EXPENSE_COLS = {"date": INCOME_COLS["date"], "amount": INCOME_COLS["amount"] + ["έξοδα", "εξοδα"],
                "category": ["category", "κατηγορία", "κατηγορια"],
                "vat_rate": INCOME_COLS["vat_rate"], "note": ["note", "σημείωση", "περιγραφή"]}


def _map_header(header: list[str], spec: dict) -> dict[str, int]:
    norm = [h.strip().lower() for h in header]
    out = {}
    for key, names in spec.items():
        for n in names:
            if n.lower() in norm:
                out[key] = norm.index(n.lower())
                break
    if "date" not in out or "amount" not in out:
        raise ValueError(f"Το CSV χρειάζεται στήλες ημερομηνίας και ποσού. Βρέθηκαν: {header}")
    return out


def import_csv(conn, path: str | Path, kind: str = "income") -> int:
    spec = INCOME_COLS if kind == "income" else EXPENSE_COLS
    with open(path, newline="", encoding="utf-8-sig") as fh:
        sample = fh.read(2048)
        fh.seek(0)
        dialect = csv.Sniffer().sniff(sample, delimiters=",;\t")
        rows = list(csv.reader(fh, dialect))
    cols = _map_header(rows[0], spec)
    n = 0
    for row in rows[1:]:
        if not any(c.strip() for c in row):
            continue
        kw = {k: row[i] for k, i in cols.items() if i < len(row) and row[i].strip()}
        if kind == "income":
            add_income(conn, **kw)
        else:
            add_expense(conn, **kw)
        n += 1
    return n
