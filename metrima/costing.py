"""Κοστολόγηση συνταγής: καθαρές συναρτήσεις, χωρίς βάση δεδομένων.

Τύποι:
  κόστος υλικού   = τιμή αγοράς ÷ ποσότητα συσκευασίας × ποσότητα στη συνταγή
  κόστος μερίδας  = Σ υλικών ÷ μερίδες
  τιμή χωρίς ΦΠΑ  = τιμή με ΦΠΑ ÷ (1 + ΦΠΑ)
  περιθώριο       = (τιμή χωρίς ΦΠΑ − κόστος μερίδας) ÷ τιμή χωρίς ΦΠΑ
  food cost       = κόστος μερίδας ÷ τιμή χωρίς ΦΠΑ  (= 1 − περιθώριο)
  τιμή για στόχο  = κόστος μερίδας ÷ (1 − περιθώριο) × (1 + ΦΠΑ)
"""

from __future__ import annotations

from dataclasses import dataclass, field

from .money import unit_base


@dataclass
class Ingredient:
    name: str
    pack_price: float          # € χωρίς ΦΠΑ, όπως στο τιμολόγιο
    pack_qty: float = 1.0      # π.χ. 1 (κιλό), 50 (τεμ.)
    pack_unit: str = "kg"
    use_qty: float = 0.0       # ποσότητα στη συνταγή (για όλη τη συνταγή)
    use_unit: str = "g"

    def cost(self) -> float:
        pb, pf = unit_base(self.pack_unit)
        ub, uf = unit_base(self.use_unit)
        if pb != ub:
            raise ValueError(f"{self.name}: ασύμβατες μονάδες {self.pack_unit} / {self.use_unit}")
        per_base = self.pack_price / (self.pack_qty * pf)
        return per_base * self.use_qty * uf


@dataclass
class CostResult:
    total_cost: float
    portion_cost: float
    lines: list[tuple[str, float]] = field(default_factory=list)
    price_gross: float | None = None
    price_net: float | None = None
    margin: float | None = None
    food_cost: float | None = None
    profit_per_portion: float | None = None


def price_net(price_gross: float, vat_pct: float) -> float:
    return price_gross / (1 + vat_pct / 100)


def price_for_margin(portion_cost: float, margin: float, vat_pct: float) -> float:
    """Τιμή με ΦΠΑ που κρατά το ζητούμενο περιθώριο (margin σε 0..1)."""
    if margin >= 1:
        raise ValueError("Το περιθώριο πρέπει να είναι κάτω από 100%")
    return portion_cost / (1 - margin) * (1 + vat_pct / 100)


def compute(ingredients: list[Ingredient], portions: float = 1, price_gross: float | None = None,
            vat_pct: float = 13, target_margin: float | None = None) -> CostResult:
    lines = [(i.name, i.cost()) for i in ingredients]
    total = sum(c for _, c in lines)
    portion = total / (portions or 1)
    res = CostResult(total_cost=total, portion_cost=portion, lines=lines)
    if price_gross is None and target_margin is not None:
        price_gross = price_for_margin(portion, target_margin, vat_pct)
    if price_gross:
        net = price_net(price_gross, vat_pct)
        res.price_gross = price_gross
        res.price_net = net
        res.margin = (net - portion) / net
        res.food_cost = portion / net
        res.profit_per_portion = net - portion
    return res
