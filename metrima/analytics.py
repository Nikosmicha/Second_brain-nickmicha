"""Ανάλυση: επισκόπηση μήνα, συγκρίσεις, ημέρες εβδομάδας, πηγές, πορεία και στόχος."""

from __future__ import annotations

import datetime as dt

from .core import current_month, days_in_month, get_goal, month_bounds, shift_month
from .money import net_of_vat

WEEKDAYS = ["Δευτέρα", "Τρίτη", "Τετάρτη", "Πέμπτη", "Παρασκευή", "Σάββατο", "Κυριακή"]
WEEKDAYS_SHORT = ["Δε", "Τρ", "Τε", "Πε", "Πα", "Σα", "Κυ"]
BEST_DAY_ART = ["Η", "Η", "Η", "Η", "Η", "Το", "Η"]


def _range(ym: str, upto_day: int | None):
    start, end = month_bounds(ym)
    if upto_day:
        y, m = map(int, ym.split("-"))
        d = min(upto_day, days_in_month(ym))
        end = (dt.date(y, m, d) + dt.timedelta(days=1)).isoformat()
    return start, end


def period_summary(conn, start: str, end: str) -> dict:
    inc = conn.execute("SELECT * FROM income WHERE date>=? AND date<?", (start, end)).fetchall()
    exp = conn.execute("SELECT * FROM expenses WHERE date>=? AND date<?", (start, end)).fetchall()
    gross = sum(r["amount"] for r in inc)
    net = sum(net_of_vat(r["amount"], r["vat_rate"]) for r in inc)
    tips = sum(r["tips"] for r in inc)
    hours = sum(r["hours"] for r in inc)
    customers = sum(r["customers"] for r in inc)
    days = len({r["date"] for r in inc})
    # Αγορές (Business): τα τιμολόγια μετράνε ως έξοδο με την ημερομηνία τους, μείον τα πιστωτικά
    pur = conn.execute("SELECT COALESCE(SUM(CASE kind WHEN 'credit' THEN -net ELSE net END),0) AS net, "
                       "COALESCE(SUM(CASE kind WHEN 'credit' THEN -vat ELSE vat END),0) AS vat "
                       "FROM invoices WHERE date>=? AND date<?", (start, end)).fetchone()
    purchases = pur["net"] + pur["vat"]
    expenses = sum(r["amount"] for r in exp) + purchases
    expenses_net = sum(net_of_vat(r["amount"], r["vat_rate"]) for r in exp) + pur["net"]
    revenue = gross + tips
    profit = revenue - expenses
    return {
        "start": start, "end": end,
        "revenue": revenue,             # εισπράξεις + tips
        "income_gross": gross,          # εισπράξεις με ΦΠΑ
        "income_net": net,
        "vat_collected": gross - net,
        "tips": tips,
        "hours": hours,
        "customers": customers,
        "days_worked": days,
        "expenses": expenses,
        "purchases": purchases,
        "vat_paid": expenses - expenses_net,
        "profit": profit,
        "profit_net": net + tips - expenses_net,
        "margin": (profit / revenue) if revenue else None,
        "per_hour": (revenue / hours) if hours else None,
        "per_day": (revenue / days) if days else None,
        "per_customer": (revenue / customers) if customers else None,
    }


def month_summary(conn, ym: str | None = None, upto_day: int | None = None) -> dict:
    ym = ym or current_month()
    s = period_summary(conn, *_range(ym, upto_day))
    s["month"] = ym
    s["goal"] = get_goal(conn, ym)
    return s


def _delta(a, b):
    if a is None or b in (None, 0):
        return None
    return (a - b) / abs(b)


def compare(conn, ym: str | None = None, like_for_like: bool | None = None) -> dict:
    """Μήνας με προηγούμενο και με τον ίδιο μήνα πέρσι. Για τον τρέχοντα μήνα,
    συγκρίνει μέχρι την ίδια ημέρα του μήνα (like-for-like)."""
    ym = ym or current_month()
    today = dt.date.today()
    if like_for_like is None:
        like_for_like = ym == today.strftime("%Y-%m")
    upto = today.day if like_for_like else None
    cur = month_summary(conn, ym, upto)
    prev = month_summary(conn, shift_month(ym, -1), upto)
    last_year = month_summary(conn, shift_month(ym, -12), upto)
    keys = ["revenue", "expenses", "profit", "per_hour", "tips", "customers", "hours"]
    return {
        "month": ym, "upto_day": upto,
        "current": cur, "previous": prev, "last_year": last_year,
        "vs_previous": {k: _delta(cur[k], prev[k]) for k in keys},
        "vs_last_year": {k: _delta(cur[k], last_year[k]) for k in keys},
    }


def by_weekday(conn, start: str, end: str) -> dict:
    rows = conn.execute("SELECT date, SUM(amount+tips) AS rev, SUM(hours) AS h "
                        "FROM income WHERE date>=? AND date<? GROUP BY date", (start, end)).fetchall()
    agg = [{"weekday": WEEKDAYS[i], "short": WEEKDAYS_SHORT[i], "revenue": 0, "hours": 0.0, "days": 0}
           for i in range(7)]
    for r in rows:
        wd = dt.date.fromisoformat(r["date"]).weekday()
        agg[wd]["revenue"] += r["rev"]
        agg[wd]["hours"] += r["h"] or 0
        agg[wd]["days"] += 1
    for a in agg:
        a["avg_per_day"] = a["revenue"] / a["days"] if a["days"] else None
        a["per_hour"] = a["revenue"] / a["hours"] if a["hours"] else None
    worked = [i for i in range(7) if agg[i]["days"]]
    best = max(worked, key=lambda i: agg[i]["avg_per_day"]) if worked else None
    with_hours = [i for i in worked if agg[i]["per_hour"]]
    best_hour = max(with_hours, key=lambda i: agg[i]["per_hour"]) if with_hours else None
    return {
        "days": agg,
        "best_day": WEEKDAYS[best] if best is not None else None,
        "best_day_sentence": f"{BEST_DAY_ART[best]} {WEEKDAYS[best]} είναι η καλύτερή σου μέρα"
        if best is not None else None,
        "best_per_hour_day": WEEKDAYS[best_hour] if best_hour is not None else None,
    }


def by_source(conn, start: str, end: str) -> list[dict]:
    rows = conn.execute("SELECT source, SUM(amount) AS amount, SUM(tips) AS tips, SUM(hours) AS hours, "
                        "SUM(customers) AS customers FROM income WHERE date>=? AND date<? "
                        "GROUP BY source ORDER BY SUM(amount) DESC", (start, end)).fetchall()
    total = sum(r["amount"] for r in rows) or 0
    return [{**dict(r), "share": (r["amount"] / total) if total else None} for r in rows]


def by_category(conn, start: str, end: str) -> list[dict]:
    rows = conn.execute("SELECT category, SUM(amount) AS amount, COUNT(*) AS n FROM expenses "
                        "WHERE date>=? AND date<? GROUP BY category ORDER BY SUM(amount) DESC",
                        (start, end)).fetchall()
    rows = [dict(r) for r in rows]
    pur = conn.execute("SELECT COALESCE(SUM(CASE kind WHEN 'credit' THEN -(net+vat) ELSE net+vat END),0) AS a, "
                       "COUNT(*) AS n FROM invoices WHERE date>=? AND date<?", (start, end)).fetchone()
    if pur["n"]:
        rows.append({"category": "Αγορές (τιμολόγια)", "amount": pur["a"], "n": pur["n"]})
        rows.sort(key=lambda r: -r["amount"])
    total = sum(r["amount"] for r in rows) or 0
    return [{**r, "share": (r["amount"] / total) if total else None} for r in rows]


def pace(conn, ym: str | None = None, months_avg: int = 6, today: dt.date | None = None) -> dict:
    """Πορεία του μήνα: μέχρι σήμερα vs μέσος όρος Ν μηνών (ίδιο διάστημα) και στόχος."""
    today = today or dt.date.today()
    ym = ym or today.strftime("%Y-%m")
    is_current = ym == today.strftime("%Y-%m")
    upto = today.day if is_current else days_in_month(ym)
    cur = month_summary(conn, ym, upto)["revenue"]
    past = []
    for k in range(1, months_avg + 1):
        m = shift_month(ym, -k)
        s = month_summary(conn, m, upto)
        if s["days_worked"]:
            past.append(s["revenue"])
    avg = sum(past) / len(past) if past else None
    full_avg_vals = [month_summary(conn, shift_month(ym, -k))["revenue"] for k in range(1, months_avg + 1)]
    full_avg_vals = [v for v in full_avg_vals if v]
    goal = get_goal(conn, ym)
    days_left = days_in_month(ym) - upto
    remaining = max(goal - cur, 0) if goal else None
    # Γραμμή ανά ημέρα (σωρευτικά) για γράφημα
    start, _ = month_bounds(ym)
    daily = conn.execute("SELECT date, SUM(amount+tips) AS rev FROM income WHERE date>=? AND date<? "
                         "GROUP BY date", (start, _range(ym, upto)[1])).fetchall()
    by_day = {int(r["date"][8:10]): r["rev"] for r in daily}
    cum, running = [], 0
    for d in range(1, upto + 1):
        running += by_day.get(d, 0)
        cum.append(running)
    return {
        "month": ym, "upto_day": upto, "to_date": cur,
        "avg_same_period": avg, "vs_avg": _delta(cur, avg),
        "avg_full_month": (sum(full_avg_vals) / len(full_avg_vals)) if full_avg_vals else None,
        "months_in_avg": len(past),
        "goal": goal, "goal_progress": (cur / goal) if goal else None,
        "remaining": remaining, "days_left": days_left,
        "needed_per_day": (remaining / days_left) if remaining and days_left else None,
        "cumulative": cum,
    }


def trend(conn, months: int = 12, end_month: str | None = None) -> list[dict]:
    end_month = end_month or current_month()
    out = []
    for k in range(months - 1, -1, -1):
        m = shift_month(end_month, -k)
        s = month_summary(conn, m)
        out.append({"month": m, "revenue": s["revenue"], "expenses": s["expenses"],
                    "profit": s["profit"], "per_hour": s["per_hour"]})
    return out


def overview(conn, ym: str | None = None) -> dict:
    """Όλα μαζί για μια οθόνη/αναφορά."""
    ym = ym or current_month()
    start, end = month_bounds(ym)
    return {
        "summary": month_summary(conn, ym),
        "compare": compare(conn, ym),
        # ημέρες εβδομάδας: τελευταίοι 3 μήνες για πιο σταθερή εικόνα
        "weekday": by_weekday(conn, month_bounds(shift_month(ym, -2))[0], end),
        "sources": by_source(conn, start, end),
        "categories": by_category(conn, start, end),
        "pace": pace(conn, ym),
        "trend": trend(conn, 12, ym),
    }
