"""Δοκιμαστικά δεδομένα για να δεις την εφαρμογή γεμάτη."""

from __future__ import annotations

import datetime as dt
import random

from . import business as biz
from . import core
from .db import set_setting


def seed(conn, kind: str = "solo", months: int = 14, today: dt.date | None = None) -> int:
    rnd = random.Random(42)
    today = today or dt.date.today()
    start = (today.replace(day=1) - dt.timedelta(days=31 * (months - 1))).replace(day=1)
    n = 0
    if kind == "solo":
        set_setting(conn, "plan", "solo")
        core.add_recurring(conn, "ΕΦΚΑ", "245", "ΕΦΚΑ", 28, start_month=start.strftime("%Y-%m"))
        core.add_recurring(conn, "Λογιστής", "60", "Λογιστής", 5, start_month=start.strftime("%Y-%m"))
        core.add_recurring(conn, "Κινητό", "25", "Λογαριασμοί", 15, start_month=start.strftime("%Y-%m"))
        core.set_goal(conn, "2200")
        weekday_boost = [0.8, 0.8, 0.9, 1.0, 1.3, 1.25, 1.35]
        d = start
        while d <= today:
            if rnd.random() < 0.8:
                f = weekday_boost[d.weekday()] * (1 + (d.year - start.year) * 0.05)
                hours = rnd.choice([5, 6, 6.5, 7, 8])
                ef = round(hours * 7.4 * f * rnd.uniform(0.85, 1.15), 2)
                wo = round(hours * 4.9 * f * rnd.uniform(0.8, 1.2), 2)
                core.add_income(conn, ef, "e-food", d.isoformat(), tips=round(rnd.uniform(2, 9), 2),
                                hours=hours * 0.6, customers=int(hours * 1.9))
                core.add_income(conn, wo, "Wolt", d.isoformat(), tips=round(rnd.uniform(0, 5), 2),
                                hours=hours * 0.4, customers=int(hours * 1.2))
                n += 2
                if rnd.random() < 0.35:
                    core.add_expense(conn, round(rnd.uniform(15, 30), 2), "Καύσιμα", d.isoformat(), 24)
                    n += 1
            d += dt.timedelta(days=1)
        core.add_expense(conn, "140", "Service", (today - dt.timedelta(days=40)).isoformat(), 24, "Λάδια, φρένα")
        return n + 1

    # business: καφέ
    set_setting(conn, "plan", "business")
    set_setting(conn, "default_vat", "13")
    set_setting(conn, "business_name", "Καφέ Παράδειγμα")
    sm = start.strftime("%Y-%m")
    core.add_recurring(conn, "Ενοίκιο", "1200", "Ενοίκιο", 1, start_month=sm)
    core.add_recurring(conn, "Λογιστής", "150", "Λογιστής", 5, start_month=sm)
    core.add_recurring(conn, "Μισθοδοσία", "4800", "Μισθοδοσία", 30, start_month=sm)
    core.set_goal(conn, "14000")
    d = start
    while d <= today:
        f = [0.85, 0.85, 0.9, 0.95, 1.15, 1.35, 1.3][d.weekday()]
        core.add_income(conn, round(330 * f * rnd.uniform(0.85, 1.15), 2), "Σάλα", d.isoformat(), 13,
                        tips=round(rnd.uniform(10, 30), 2), customers=int(110 * f))
        core.add_income(conn, round(80 * f * rnd.uniform(0.7, 1.3), 2), "Delivery", d.isoformat(), 13)
        core.add_income(conn, round(55 * f * rnd.uniform(0.7, 1.3), 2), "Take away", d.isoformat(), 13)
        n += 3
        d += dt.timedelta(days=1)

    old = today - dt.timedelta(days=60)
    biz.add_invoice(conn, "Καφεκοπτείο Αθηνών", [
        biz.Line("Καφές espresso", 10, "kg", 18.00, 13),
        biz.Line("Ποτήρι 12oz", 1000, "τεμ", 0.045, 24),
        biz.Line("Καπάκι", 1000, "τεμ", 0.02, 24)], date=old.isoformat(), number="Α-1021")
    biz.add_invoice(conn, "Γαλακτοκομικά Ηπείρου", [biz.Line("Γάλα", 24, "l", 1.10, 13)],
                    date=old.isoformat(), number="2290")
    biz.add_invoice(conn, "Χονδρική Νικολάου", [biz.Line("Καφές espresso", 5, "kg", 19.80, 13),
                                               biz.Line("Ζάχαρη", 10, "kg", 0.95, 13)],
                    date=(old + dt.timedelta(days=10)).isoformat(), number="Τ-88")
    biz.add_product(conn, "Freddo espresso", 3.50, 13)
    biz.set_recipe(conn, "Freddo espresso", [("Καφές espresso", 18, "g"), ("Ποτήρι 12oz", 1, "τεμ"),
                                             ("Καπάκι", 1, "τεμ"), ("Ζάχαρη", 8, "g")])
    biz.add_product(conn, "Freddo cappuccino", 4.00, 13)
    biz.set_recipe(conn, "Freddo cappuccino", [("Καφές espresso", 18, "g"), ("Γάλα", 120, "ml"),
                                               ("Ποτήρι 12oz", 1, "τεμ"), ("Καπάκι", 1, "τεμ")])
    # Νέο, ακριβότερο τιμολόγιο -> ειδοποίηση
    biz.add_invoice(conn, "Καφεκοπτείο Αθηνών", [biz.Line("Καφές espresso", 10, "kg", 21.50, 13)],
                    date=(today - dt.timedelta(days=3)).isoformat(), number="Α-1102")
    biz.add_payment(conn, "Καφεκοπτείο Αθηνών", "200", (today - dt.timedelta(days=30)).isoformat())
    biz.add_payment(conn, "Γαλακτοκομικά Ηπείρου", "29.83", (today - dt.timedelta(days=50)).isoformat())
    return n
