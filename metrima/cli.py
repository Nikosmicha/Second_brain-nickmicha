"""Γραμμή εντολών. Παράδειγμα:  python -m metrima esoda 128 --pigi Dine-in --ores 7.5

Κάθε εντολή δέχεται --json για έξοδο που διαβάζεται από προγράμματα (π.χ. το Claude Code).
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

from . import analytics as an
from . import business as biz
from . import core, costing
from .db import connect, get_setting, set_setting
from .money import fmt, fmt_pct, to_number
from .report_html import month_name, render


def out(args, data, text: str):
    if args.json:
        print(json.dumps(data, ensure_ascii=False, indent=2, default=str))
    else:
        print(text)


def need_business(conn):
    if get_setting(conn, "plan", "solo") != "business":
        raise SystemExit("Αυτό είναι δυνατότητα του Business. Ενεργοποίησέ το με: python -m metrima init --plan business")


# ---------------- handlers ----------------

def cmd_init(conn, a):
    if a.plan:
        set_setting(conn, "plan", a.plan)
    if a.vat is not None:
        set_setting(conn, "default_vat", a.vat)
    if a.name:
        set_setting(conn, "business_name", a.name)
    data = {"plan": get_setting(conn, "plan", "solo"), "default_vat": get_setting(conn, "default_vat", "0"),
            "name": get_setting(conn, "business_name", "")}
    out(a, data, f"Ρυθμίσεις: πλάνο {data['plan']}, ΦΠΑ εσόδων {data['default_vat']}%, όνομα «{data['name']}»")


def _vat(conn, a):
    return a.fpa if a.fpa is not None else to_number(get_setting(conn, "default_vat", "0"))


def cmd_income(conn, a):
    rid = core.add_income(conn, a.amount, a.source, a.date, _vat(conn, a), a.tips, a.hours, a.customers, a.note)
    day = core.parse_date(a.date)
    s = an.period_summary(conn, day, (core.dt.date.fromisoformat(day) + core.dt.timedelta(days=1)).isoformat())
    out(a, {"id": rid, "day": s}, f"✓ Έσοδο #{rid}: {fmt(core.to_cents(a.amount))} ({a.source}) στις {day}\n"
        f"  Σύνολο ημέρας: έσοδα {fmt(s['revenue'])}, έξοδα {fmt(s['expenses'])}, κέρδος {fmt(s['profit'], sign=True)}")


def cmd_expense(conn, a):
    rid = core.add_expense(conn, a.amount, a.category, a.date, a.fpa or 0, a.note)
    out(a, {"id": rid}, f"✓ Έξοδο #{rid}: {fmt(core.to_cents(a.amount))} ({a.category}) στις {core.parse_date(a.date)}")


def cmd_list(conn, a):
    ym = a.month or core.current_month()
    inc, exp = core.list_entries(conn, *core.month_bounds(ym))
    lines = [f"Καταχωρήσεις {month_name(ym)}", "Έσοδα:"]
    lines += [f"  #{r['id']:<4} {r['date']}  {r['source']:<14} {fmt(r['amount']):>12}"
              + (f"  tips {fmt(r['tips'])}" if r['tips'] else "") + (f"  {r['hours']:g}ώ" if r['hours'] else "")
              + (f"  {r['customers']} πελ." if r['customers'] else "") for r in inc] or ["  —"]
    lines.append("Έξοδα:")
    lines += [f"  #{r['id']:<4} {r['date']}  {r['category']:<14} {fmt(r['amount']):>12}  {r['note'] or ''}"
              for r in exp] or ["  —"]
    out(a, {"income": inc, "expenses": exp}, "\n".join(lines))


def cmd_delete(conn, a):
    ok = core.delete_entry(conn, a.kind, a.id)
    out(a, {"deleted": ok}, "✓ Διαγράφηκε" if ok else "Δεν βρέθηκε η καταχώρηση")


def cmd_recurring(conn, a):
    if a.action == "add":
        rid = core.add_recurring(conn, a.name, a.amount, a.category, a.day, a.fpa or 0, a.start)
        posted = core.post_recurring(conn)
        out(a, {"id": rid, "posted": posted}, f"✓ Πάγιο #{rid}: {a.name} {fmt(core.to_cents(a.amount))} κάθε {a.day} του μήνα"
            + (f" · καταχωρήθηκαν {len(posted)} μήνες" if posted else ""))
    elif a.action == "off":
        core.set_recurring_active(conn, int(a.name), False)
        out(a, {"ok": True}, "✓ Απενεργοποιήθηκε")
    elif a.action == "post":
        posted = core.post_recurring(conn)
        out(a, posted, f"Καταχωρήθηκαν {len(posted)} πάγια")
    else:
        rows = core.list_recurring(conn)
        out(a, rows, "\n".join(f"#{r['id']:<3} {'●' if r['active'] else '○'} {r['name']:<20} {fmt(r['amount']):>12}  "
                               f"ημέρα {r['day']} · {r['category']}" for r in rows) or "Δεν υπάρχουν πάγια")


def cmd_goal(conn, a):
    core.set_goal(conn, a.amount, a.month)
    out(a, {"ok": True}, f"✓ Στόχος {'για ' + a.month if a.month else 'κάθε μήνα'}: {fmt(core.to_cents(a.amount))}")


def _summary_text(s, title):
    t = [title,
         f"  Έσοδα     {fmt(s['revenue']):>14}   ({s['days_worked']} ημέρες)",
         f"    καθαρό {fmt(s['income_net'])} + ΦΠΑ {fmt(s['vat_collected'])} + tips {fmt(s['tips'])}",
         f"  Έξοδα     {fmt(s['expenses']):>14}",
         f"  Κέρδος    {fmt(s['profit']):>14}   περιθώριο {fmt_pct(s['margin'])}",
         f"  Ανά ημέρα {fmt(s['per_day']):>14}"]
    if s["hours"]:
        t.append(f"  Ανά ώρα   {fmt(s['per_hour']):>14}   ({s['hours']:g} ώρες)")
    if s["customers"]:
        t.append(f"  Πελάτες   {s['customers']:>14}   ({fmt(s['per_customer'])} ο καθένας)")
    return t


def cmd_summary(conn, a):
    o = an.overview(conn, a.month)
    s, c, p, wd = o["summary"], o["compare"], o["pace"], o["weekday"]
    t = _summary_text(s, f"Επισκόπηση · {month_name(s['month'])}")
    vp = c["vs_previous"]
    t.append(f"\n  Σε σχέση με τον προηγούμενο μήνα{' (ίδιες ημέρες)' if c['upto_day'] else ''}: "
             f"έσοδα {fmt_pct(vp['revenue'], True)}, έξοδα {fmt_pct(vp['expenses'], True)}, "
             f"κέρδος {fmt_pct(vp['profit'], True)}")
    if p["goal"]:
        if not p["remaining"]:
            tail = " · ✓ επιτεύχθηκε"
        elif p["days_left"]:
            tail = f" · λείπουν {fmt(p['remaining'])} σε {p['days_left']} ημέρες ({fmt(p['needed_per_day'])}/ημέρα)"
        else:
            tail = f" · έκλεισε στο {fmt_pct(p['goal_progress'])} του στόχου"
        t.append(f"  Στόχος: {fmt(p['to_date'])} από {fmt(p['goal'])}{tail}")
    if wd["best_day_sentence"]:
        t.append(f"  {wd['best_day_sentence']}")
    if o["sources"]:
        t.append("  Πηγές: " + ", ".join(f"{r['source']} {fmt_pct(r['share'])}" for r in o["sources"]))
    if o["categories"]:
        t.append("  Έξοδα: " + ", ".join(f"{r['category']} {fmt(r['amount'])}" for r in o["categories"][:5]))
    out(a, o, "\n".join(t))


def cmd_compare(conn, a):
    c = an.compare(conn, a.month)
    rows = [("Έσοδα", "revenue", True), ("Έξοδα", "expenses", True), ("Κέρδος", "profit", True),
            ("Ανά ώρα", "per_hour", True), ("Tips", "tips", True)]
    ym = c["month"]
    head = f"{'':10}{month_name(ym):>18}{'Προηγ. μήνας':>18}{'':>8}{'Πέρσι':>16}{'':>8}"
    t = [f"Σύγκριση{' μέχρι τις ' + str(c['upto_day']) + ' του μήνα' if c['upto_day'] else ''}", head]
    for label, k, _ in rows:
        t.append(f"{label:10}{fmt(c['current'][k]):>18}{fmt(c['previous'][k]):>18}"
                 f"{fmt_pct(c['vs_previous'][k], True):>8}{fmt(c['last_year'][k]):>16}"
                 f"{fmt_pct(c['vs_last_year'][k], True):>8}")
    out(a, c, "\n".join(t))


def cmd_weekday(conn, a):
    ym = a.month or core.current_month()
    start = core.month_bounds(core.shift_month(ym, -(a.months - 1)))[0]
    end = core.month_bounds(ym)[1]
    w = an.by_weekday(conn, start, end)
    mx = max((d["avg_per_day"] or 0) for d in w["days"]) or 1
    t = [f"Έσοδα ανά ημέρα εβδομάδας (τελευταίοι {a.months} μήνες, μέσος όρος ανά εργάσιμη)"]
    for d in w["days"]:
        bar = "█" * int(round((d["avg_per_day"] or 0) / mx * 24))
        t.append(f"  {d['short']}  {bar:<24} {fmt(d['avg_per_day']):>12}"
                 + (f"  {fmt(d['per_hour'])}/ώρα" if d["per_hour"] else ""))
    if w["best_day_sentence"]:
        t.append(w["best_day_sentence"])
    out(a, w, "\n".join(t))


def cmd_sources(conn, a):
    ym = a.month or core.current_month()
    rows = an.by_source(conn, *core.month_bounds(ym))
    out(a, rows, "\n".join(f"{r['source']:<16}{fmt(r['amount']):>14}  {fmt_pct(r['share']):>5}"
                           + (f"  tips {fmt(r['tips'])}" if r['tips'] else "") for r in rows) or "—")


def cmd_trend(conn, a):
    rows = an.trend(conn, a.months, a.month)
    out(a, rows, "\n".join(f"{r['month']}  έσοδα {fmt(r['revenue']):>13}  έξοδα {fmt(r['expenses']):>13}  "
                           f"κέρδος {fmt(r['profit']):>13}" for r in rows))


def cmd_report(conn, a):
    ym = a.month or core.current_month()
    path = Path(a.out or f"reports/{ym}.html")
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(render(conn, ym, get_setting(conn, "business_name", "metrima") or "metrima"), encoding="utf-8")
    out(a, {"path": str(path)}, f"✓ Αναφορά: {path}")


def cmd_import(conn, a):
    n = core.import_csv(conn, a.file, a.kind)
    out(a, {"imported": n}, f"✓ Εισήχθησαν {n} γραμμές ({a.kind})")


def cmd_cost(conn, a):
    ings = []
    for spec in a.ing:
        p = [x.strip() for x in spec.split(";")]
        if len(p) != 6:
            raise SystemExit("--ing 'υλικό;τιμή αγοράς;ποσότητα συσκευασίας;μονάδα;ποσότητα στη συνταγή;μονάδα'")
        ings.append(costing.Ingredient(p[0], to_number(p[1]), to_number(p[2]), p[3], to_number(p[4]), p[5]))
    r = costing.compute(ings, a.portions, a.price, a.vat, a.margin / 100 if a.margin is not None else None)
    e = lambda v: fmt(v * 100)  # noqa: E731
    pc = lambda v: f"{v * 100:.1f} %".replace(".", ",")  # noqa: E731
    t = ["Κοστολόγηση συνταγής"] + [f"  {n:<20}{e(c):>12}" for n, c in r.lines]
    t += [f"  {'Σύνολο συνταγής':<20}{e(r.total_cost):>12}", f"  {'Κόστος μερίδας':<20}{e(r.portion_cost):>12}"]
    if r.price_gross:
        t += [f"  {'Τιμή με ΦΠΑ ' + format(a.vat, 'g') + '%':<20}{e(r.price_gross):>12}  (χωρίς ΦΠΑ {e(r.price_net)})",
              f"  {'Περιθώριο':<20}{pc(r.margin):>12}",
              f"  {'Food cost':<20}{pc(r.food_cost):>12}",
              f"  {'Κέρδος ανά μερίδα':<20}{e(r.profit_per_portion):>12}"]
    out(a, r.__dict__, "\n".join(t))


def cmd_invoice(conn, a):
    need_business(conn)
    lines = [biz.Line.parse(s) for s in (a.line or [])]
    r = biz.add_invoice(conn, a.supplier, lines, a.date, a.number, "credit" if a.credit else "invoice",
                        a.net, a.vat)
    t = [f"✓ {'Πιστωτικό' if a.credit else 'Τιμολόγιο'} #{r['invoice_id']} από {a.supplier}: "
         f"καθαρό {fmt(r['net'])} + ΦΠΑ {fmt(r['vat'])} = {fmt(r['total'])}"]
    t += [f"  ⚠ {al['message']}" for al in r["alerts"]]
    out(a, r, "\n".join(t))


def cmd_pay(conn, a):
    need_business(conn)
    biz.add_payment(conn, a.supplier, a.amount, a.date, a.note)
    bal = next(b for b in biz.balances(conn) if b["name"] == a.supplier)
    out(a, bal, f"✓ Πληρωμή {fmt(core.to_cents(a.amount))} στον/στην {a.supplier}. Υπόλοιπο: {fmt(bal['balance'])}")


def cmd_balances(conn, a):
    need_business(conn)
    rows = biz.balances(conn)
    total = sum(r["balance"] for r in rows)
    out(a, rows, "\n".join(f"{r['name']:<28}{fmt(r['balance']):>14}" for r in rows) + f"\n{'Σύνολο':<28}{fmt(total):>14}")


def cmd_prices(conn, a):
    need_business(conn)
    hist = biz.price_history(conn, a.item)
    comp = biz.supplier_comparison(conn, a.item)
    t = [f"Ιστορικό τιμών: {a.item}"] + [f"  {h['date']}  {h['supplier']:<24} {fmt(h['unit_price'])}/{h['unit']}" for h in hist]
    if len(comp) > 1:
        t.append("Φθηνότερος τώρα: " + comp[0]["supplier"])
    out(a, {"history": hist, "by_supplier": comp}, "\n".join(t))


def cmd_product(conn, a):
    need_business(conn)
    if a.action == "add":
        biz.add_product(conn, a.name, a.price or 0, a.vat, a.portions)
        if a.ing:
            lines = []
            for s in a.ing:
                p = [x.strip() for x in s.split(";")]
                lines.append((p[0], to_number(p[1]), p[2]))
            biz.set_recipe(conn, a.name, lines)
        out(a, {"ok": True}, f"✓ Προϊόν «{a.name}» αποθηκεύτηκε")
        return
    if a.action == "price":
        biz.set_price(conn, a.name, a.price)
        out(a, {"ok": True}, f"✓ Νέα τιμή για «{a.name}»: {fmt(core.to_cents(a.price))}")
        return
    if a.action == "show":
        c = biz.product_cost(conn, biz.product_id(conn, a.name))
        t = [f"{c['name']} · τιμή {fmt(c['price'])} (ΦΠΑ {c['vat_rate']:g}%) · {c['portions']:g} μερίδες"]
        t += [f"  {l['item']:<22}{l['qty']:>8g} {l['unit']:<4}{fmt(l['cost']) if l['cost'] is not None else 'χωρίς τιμή':>12}"
              for l in c["lines"]]
        t += [f"  Κόστος μερίδας {fmt(c['portion_cost'])} · περιθώριο {fmt_pct(c['margin'])} · food cost {fmt_pct(c['food_cost'])}"]
        out(a, c, "\n".join(t))
        return
    rows = biz.costing_table(conn, a.below / 100 if a.below is not None else None)
    out(a, rows, "\n".join(f"{r['name']:<24} κόστος {fmt(r['portion_cost']):>10}  τιμή {fmt(r['price']):>10}  "
                           f"περιθώριο {fmt_pct(r['margin']):>5}" + ("  ⚠ λείπουν τιμές" if r["missing_prices"] else "")
                           for r in rows) or "Δεν υπάρχουν προϊόντα")


def cmd_alerts(conn, a):
    rows = biz.list_alerts(conn, unseen_only=not a.all, mark_seen=a.seen)
    out(a, rows, "\n".join(f"⚠ {r['created_at'][:10]} {r['message']}" for r in rows) or "Καμία νέα ειδοποίηση")


def cmd_user(conn, a):
    need_business(conn)
    uid = biz.add_user(conn, a.name, a.pin, a.role)
    out(a, {"id": uid}, f"✓ Χρήστης {a.name} ({a.role})")


def cmd_demo(conn, a):
    from .demo import seed
    n = seed(conn, a.kind)
    out(a, {"rows": n}, f"✓ Δοκιμαστικά δεδομένα ({a.kind}): {n} καταχωρήσεις")


# ---------------- parser ----------------

def build_parser() -> argparse.ArgumentParser:
    # Τα --db / --json δουλεύουν και πριν και μετά την εντολή. Στους subparsers χρησιμοποιούμε
    # SUPPRESS ώστε να μη σβήνουν την τιμή που δόθηκε πριν από την εντολή.
    common = argparse.ArgumentParser(add_help=False)
    common.add_argument("--db", default=argparse.SUPPRESS,
                        help="αρχείο βάσης (προεπιλογή: ./data/metrima.db ή $METRIMA_DB)")
    common.add_argument("--json", action="store_true", default=argparse.SUPPRESS, help="έξοδος σε JSON")

    p = argparse.ArgumentParser(prog="metrima", description="Τα οικονομικά της δουλειάς σου, καθαρά.")
    p.add_argument("--db", help="αρχείο βάσης (προεπιλογή: ./data/metrima.db ή $METRIMA_DB)")
    p.add_argument("--json", action="store_true", help="έξοδος σε JSON")
    sub = p.add_subparsers(dest="cmd", required=True)

    def add(name, fn, aliases=(), help=""):
        sp = sub.add_parser(name, aliases=list(aliases), parents=[common], help=help)
        sp.set_defaults(fn=fn)
        return sp

    s = add("init", cmd_init, help="ρυθμίσεις (πλάνο, ΦΠΑ)")
    s.add_argument("--plan", choices=["solo", "business"])
    s.add_argument("--vat", type=float, help="προεπιλεγμένος ΦΠΑ εσόδων %%")
    s.add_argument("--name")

    s = add("esoda", cmd_income, ["income"], "καταχώρηση εσόδων")
    s.add_argument("amount", help="ποσό που εισέπραξες (με ΦΠΑ, χωρίς tips)")
    s.add_argument("--pigi", "--source", dest="source", default="Γενικά")
    s.add_argument("--tips", default=0)
    s.add_argument("--ores", "--hours", dest="hours", default=0)
    s.add_argument("--pelates", "--customers", dest="customers", default=0)
    s.add_argument("--fpa", "--vat-rate", dest="fpa", type=float)
    s.add_argument("--date", "--imerominia", dest="date")
    s.add_argument("--note")

    s = add("exoda", cmd_expense, ["expense"], "καταχώρηση εξόδου")
    s.add_argument("amount")
    s.add_argument("--katigoria", "--category", dest="category", default="Λοιπά")
    s.add_argument("--fpa", "--vat-rate", dest="fpa", type=float)
    s.add_argument("--date", "--imerominia", dest="date")
    s.add_argument("--note")

    s = add("list", cmd_list, ["lista"], "καταχωρήσεις μήνα")
    s.add_argument("--month")

    s = add("delete", cmd_delete, ["diagrafi"], "διαγραφή καταχώρησης")
    s.add_argument("kind", choices=["income", "expense"])
    s.add_argument("id", type=int)

    s = add("pagia", cmd_recurring, ["recurring"], "πάγια έξοδα")
    s.add_argument("action", choices=["add", "list", "post", "off"], nargs="?", default="list")
    s.add_argument("name", nargs="?")
    s.add_argument("amount", nargs="?")
    s.add_argument("--katigoria", "--category", dest="category", default="Πάγια")
    s.add_argument("--day", type=int, default=1)
    s.add_argument("--fpa", type=float)
    s.add_argument("--start", help="YYYY-MM")

    s = add("stoxos", cmd_goal, ["goal"], "στόχος εσόδων μήνα")
    s.add_argument("amount")
    s.add_argument("--month")

    for name, fn, al, h in [("episkopisi", cmd_summary, ["summary"], "επισκόπηση μήνα"),
                            ("sygkrisi", cmd_compare, ["compare"], "σύγκριση με προηγ. μήνα και πέρσι"),
                            ("piges", cmd_sources, ["sources"], "έσοδα ανά πηγή")]:
        s = add(name, fn, al, h)
        s.add_argument("--month")

    s = add("imeres", cmd_weekday, ["weekday"], "έσοδα ανά ημέρα εβδομάδας")
    s.add_argument("--month")
    s.add_argument("--months", type=int, default=3)

    s = add("poreia", cmd_trend, ["trend"], "πορεία τελευταίων μηνών")
    s.add_argument("--month")
    s.add_argument("--months", type=int, default=12)

    s = add("anafora", cmd_report, ["report"], "αναφορά HTML")
    s.add_argument("--month")
    s.add_argument("--out")

    s = add("import", cmd_import, help="εισαγωγή από CSV")
    s.add_argument("file")
    s.add_argument("--kind", choices=["income", "expense"], default="income")

    s = add("kostologisi", cmd_cost, ["cost"], "κοστολόγηση συνταγής (χωρίς αποθήκευση)")
    s.add_argument("--ing", action="append", required=True,
                   help="'υλικό;τιμή αγοράς;ποσότητα συσκευασίας;μονάδα;ποσότητα στη συνταγή;μονάδα'")
    s.add_argument("--portions", "--merides", dest="portions", type=float, default=1)
    s.add_argument("--price", type=float, help="τιμή πώλησης με ΦΠΑ")
    s.add_argument("--vat", type=float, default=13)
    s.add_argument("--margin", type=float, help="ζητούμενο περιθώριο %% (αντί για τιμή)")

    s = add("timologio", cmd_invoice, ["invoice"], "τιμολόγιο αγοράς (Business)")
    s.add_argument("supplier")
    s.add_argument("--line", action="append", help="'είδος;ποσότητα;μονάδα;τιμή μονάδας χωρίς ΦΠΑ;ΦΠΑ%%'")
    s.add_argument("--net")
    s.add_argument("--vat")
    s.add_argument("--number")
    s.add_argument("--date")
    s.add_argument("--credit", action="store_true", help="πιστωτικό")

    s = add("pliromi", cmd_pay, ["pay"], "πληρωμή προμηθευτή (Business)")
    s.add_argument("supplier")
    s.add_argument("amount")
    s.add_argument("--date")
    s.add_argument("--note")

    add("ypoloipa", cmd_balances, ["balances"], "τι χρωστάς σε κάθε προμηθευτή (Business)")

    s = add("times", cmd_prices, ["prices"], "ιστορικό τιμών είδους (Business)")
    s.add_argument("item")

    s = add("proion", cmd_product, ["product"], "κοστολόγιο προϊόντων (Business)")
    s.add_argument("action", choices=["add", "list", "show", "price"], nargs="?", default="list")
    s.add_argument("name", nargs="?")
    s.add_argument("--price", type=float, help="τιμή πώλησης με ΦΠΑ")
    s.add_argument("--vat", type=float, default=13)
    s.add_argument("--portions", type=float, default=1)
    s.add_argument("--ing", action="append", help="'είδος;ποσότητα;μονάδα' (για όλη τη συνταγή)")
    s.add_argument("--below", type=float, help="μόνο όσα έχουν περιθώριο κάτω από %%")

    s = add("eidopoiiseis", cmd_alerts, ["alerts"], "ειδοποιήσεις ανόδου κόστους")
    s.add_argument("--all", action="store_true")
    s.add_argument("--seen", action="store_true", help="σήμανση ως διαβασμένες")

    s = add("xristis", cmd_user, ["user"], "νέος χρήστης με PIN (Business)")
    s.add_argument("name")
    s.add_argument("pin")
    s.add_argument("--role", choices=["admin", "staff"], default="staff")

    s = add("demo", cmd_demo, help="γέμισμα με δοκιμαστικά δεδομένα")
    s.add_argument("kind", choices=["solo", "business"], nargs="?", default="solo")
    return p


def main(argv: list[str] | None = None) -> int:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    args = build_parser().parse_args(argv)
    conn = connect(args.db)
    try:
        core.post_recurring(conn)  # τα πάγια μπαίνουν αυτόματα
        args.fn(conn, args)
    except (ValueError, KeyError) as exc:
        print(f"Σφάλμα: {exc}", file=sys.stderr)
        return 1
    finally:
        conn.close()
    return 0
