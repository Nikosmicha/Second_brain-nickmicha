import datetime as dt
import io
import json
import unittest
from contextlib import redirect_stdout

from metrima import analytics as an
from metrima import business as biz
from metrima import core, costing
from metrima.cli import main
from metrima.db import connect, set_setting
from metrima.money import fmt, net_of_vat, to_cents


class MoneyTests(unittest.TestCase):
    def test_to_cents(self):
        self.assertEqual(to_cents("12,40"), 1240)
        self.assertEqual(to_cents("1.234,56"), 123456)
        self.assertEqual(to_cents("1,234.56"), 123456)
        self.assertEqual(to_cents(9.8), 980)
        self.assertEqual(to_cents(""), 0)

    def test_fmt(self):
        self.assertEqual(fmt(423240), "4.232,40 €")
        self.assertEqual(fmt(-8550), "−85,50 €")
        self.assertEqual(fmt(23450, sign=True), "+234,50 €")

    def test_vat(self):
        self.assertEqual(net_of_vat(1200, 13), 1062)  # 12,00 / 1,13 = 10,62


class CostingTests(unittest.TestCase):
    def test_site_example(self):
        # κιμάς 9,80 € το κιλό, 600 γρ. στη συνταγή = 5,88 €
        r = costing.compute([costing.Ingredient("Κιμάς", 9.80, 1, "kg", 600, "g")], portions=1,
                            price_gross=12, vat_pct=13)
        self.assertAlmostEqual(r.total_cost, 5.88, places=2)
        self.assertAlmostEqual(r.price_net, 10.62, places=2)
        self.assertAlmostEqual(r.margin + r.food_cost, 1.0)

    def test_pack_of_pieces(self):
        # 2,50 € για 50 τεμ., 1 τεμ. στη συνταγή
        i = costing.Ingredient("Ποτήρι", 2.50, 50, "τεμ", 1, "τεμ")
        self.assertAlmostEqual(i.cost(), 0.05)

    def test_price_for_margin(self):
        r = costing.compute([costing.Ingredient("x", 3, 1, "kg", 1000, "g")], portions=1,
                            vat_pct=13, target_margin=0.70)
        self.assertAlmostEqual(r.margin, 0.70)
        self.assertAlmostEqual(r.price_gross, 3 / 0.3 * 1.13)

    def test_incompatible_units(self):
        with self.assertRaises(ValueError):
            costing.Ingredient("Γάλα", 1, 1, "l", 100, "g").cost()


class SoloTests(unittest.TestCase):
    def setUp(self):
        self.c = connect(":memory:")
        self.addCleanup(self.c.close)

    def test_summary_and_compare(self):
        core.add_income(self.c, "320", "Dine-in", "2026-11-20", 13, tips="10", hours=8, customers=30)
        core.add_income(self.c, "100", "Delivery", "2026-11-21", 13, hours=2)
        core.add_expense(self.c, "85,50", "Καύσιμα", "2026-11-20")
        core.add_income(self.c, "300", "Dine-in", "2026-10-10")
        s = an.month_summary(self.c, "2026-11")
        self.assertEqual(s["revenue"], 43000)
        self.assertEqual(s["expenses"], 8550)
        self.assertEqual(s["profit"], 43000 - 8550)
        self.assertEqual(s["days_worked"], 2)
        self.assertEqual(s["per_hour"], 4300)
        c = an.compare(self.c, "2026-11", like_for_like=False)
        self.assertAlmostEqual(c["vs_previous"]["revenue"], (43000 - 30000) / 30000)

    def test_weekday(self):
        core.add_income(self.c, "100", date="2026-11-20")  # Παρασκευή
        core.add_income(self.c, "50", date="2026-11-17")   # Τρίτη
        w = an.by_weekday(self.c, "2026-11-01", "2026-12-01")
        self.assertEqual(w["best_day"], "Παρασκευή")
        self.assertEqual(w["best_day_sentence"], "Η Παρασκευή είναι η καλύτερή σου μέρα")

    def test_recurring_posts_once_per_month(self):
        core.add_recurring(self.c, "Ενοίκιο", "450", day=31, start_month="2026-01")
        today = dt.date(2026, 3, 15)
        posted = core.post_recurring(self.c, today)
        self.assertEqual([p["date"] for p in posted], ["2026-01-31", "2026-02-28"])
        self.assertEqual(core.post_recurring(self.c, today), [])

    def test_goal_and_pace(self):
        core.set_goal(self.c, "6000")
        core.add_income(self.c, "4127", date="2026-11-20")
        p = an.pace(self.c, "2026-11", today=dt.date(2026, 11, 20))
        self.assertEqual(p["remaining"], 187300)
        self.assertEqual(p["days_left"], 10)

    def test_dates(self):
        self.assertEqual(core.parse_date("20/11/2026"), "2026-11-20")
        self.assertEqual(core.shift_month("2026-01", -1), "2025-12")


class BusinessTests(unittest.TestCase):
    def setUp(self):
        self.c = connect(":memory:")
        self.addCleanup(self.c.close)
        set_setting(self.c, "plan", "business")

    def test_invoice_balance_and_cost_alert(self):
        biz.add_invoice(self.c, "Καφεκοπτείο", [biz.Line("Καφές", 10, "kg", 18.0, 13)], date="2026-10-01")
        biz.add_product(self.c, "Freddo", 3.50, 13)
        biz.set_recipe(self.c, "Freddo", [("Καφές", 18, "g")])
        self.assertAlmostEqual(biz.product_cost(self.c, biz.product_id(self.c, "Freddo"))["portion_cost"], 32.4)
        r = biz.add_invoice(self.c, "Καφεκοπτείο", [biz.Line("Καφές", 10, "kg", 21.5, 13)], date="2026-11-01")
        self.assertEqual(len(r["alerts"]), 1)
        al = r["alerts"][0]
        self.assertAlmostEqual(al["new_cost"], 38.7)
        # η προτεινόμενη τιμή κρατά το παλιό περιθώριο
        net = al["suggested_price"] / 1.13
        self.assertGreaterEqual((net - al["new_cost"]) / net, al["old_margin"] - 1e-9)
        biz.add_payment(self.c, "Καφεκοπτείο", "100")
        bal = biz.balances(self.c)[0]
        self.assertEqual(bal["balance"], round(180 * 113) + round(215 * 113) - 10000)
        # οι αγορές μετράνε στα έξοδα του μήνα
        self.assertEqual(an.month_summary(self.c, "2026-11")["expenses"], round(215 * 113))

    def test_supplier_comparison(self):
        biz.add_invoice(self.c, "A", [biz.Line("Καφές", 1, "kg", 21.5)], date="2026-11-01")
        biz.add_invoice(self.c, "B", [biz.Line("Καφές", 1, "kg", 19.8)], date="2026-11-02")
        self.assertEqual(biz.supplier_comparison(self.c, "Καφές")[0]["supplier"], "B")

    def test_users_pin(self):
        biz.add_user(self.c, "Γιώργος", "1234")
        self.assertIsNotNone(biz.verify_user(self.c, "Γιώργος", "1234"))
        self.assertIsNone(biz.verify_user(self.c, "Γιώργος", "0000"))


class CliTests(unittest.TestCase):
    def test_cli_json(self):
        import tempfile
        with tempfile.TemporaryDirectory() as d:
            db = f"{d}/t.db"
            with redirect_stdout(io.StringIO()):
                self.assertEqual(main(["--db", db, "esoda", "120", "--pigi", "Wolt", "--ores", "4"]), 0)
            buf = io.StringIO()
            with redirect_stdout(buf):
                main(["--db", db, "--json", "episkopisi"])
            data = json.loads(buf.getvalue())
            self.assertEqual(data["summary"]["revenue"], 12000)
            with redirect_stdout(io.StringIO()):
                self.assertEqual(main(["--db", db, "demo", "business"]), 0)
                self.assertEqual(main(["--db", db, "anafora", "--out", f"{d}/r.html"]), 0)


if __name__ == "__main__":
    unittest.main()
