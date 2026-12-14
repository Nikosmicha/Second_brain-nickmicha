"""Χρήματα σε λεπτά (ακέραιοι), μορφοποίηση στα ελληνικά και μονάδες μέτρησης."""

from __future__ import annotations

from decimal import ROUND_HALF_UP, Decimal, InvalidOperation


def to_cents(value) -> int:
    """'12,40' / '12.40' / 12.4 -> 1240. Δέχεται ελληνικό και αγγλικό δεκαδικό."""
    if value is None or value == "":
        return 0
    if isinstance(value, int):
        return value * 100
    s = str(value).strip().replace("€", "").replace(" ", "")
    if "," in s and "." in s:
        # 1.234,56 (ελληνικό) ή 1,234.56 (αγγλικό)
        if s.rfind(",") > s.rfind("."):
            s = s.replace(".", "").replace(",", ".")
        else:
            s = s.replace(",", "")
    else:
        s = s.replace(",", ".")
    try:
        d = Decimal(s)
    except InvalidOperation as exc:
        raise ValueError(f"Μη έγκυρο ποσό: {value!r}") from exc
    return int((d * 100).quantize(Decimal("1"), rounding=ROUND_HALF_UP))


def to_number(value) -> float:
    if value is None or value == "":
        return 0.0
    return float(str(value).replace(",", "."))


def fmt(cents: int | float | None, sign: bool = False) -> str:
    """1234567 -> '12.345,67 €'"""
    if cents is None:
        return "—"
    cents = int(round(cents))
    neg = cents < 0
    whole, frac = divmod(abs(cents), 100)
    s = f"{whole:,}".replace(",", ".") + f",{frac:02d} €"
    if neg:
        return "−" + s
    return ("+" + s) if sign and cents > 0 else s


def fmt_pct(ratio: float | None, sign: bool = False) -> str:
    if ratio is None:
        return "—"
    v = round(ratio * 100)
    s = f"{abs(v)}%"
    if sign:
        return ("▲ " if v > 0 else "▼ " if v < 0 else "") + s
    return ("−" if v < 0 else "") + s


def net_of_vat(gross_cents: int, vat_rate: float) -> int:
    """Καθαρό από ποσό με ΦΠΑ. vat_rate σε % (π.χ. 24)."""
    if not vat_rate:
        return gross_cents
    return int(round(gross_cents / (1 + vat_rate / 100)))


# Μονάδες: όλα ανάγονται σε βασική μονάδα (γρ., ml, τεμ.)
UNITS = {
    "g": ("g", 1), "gr": ("g", 1), "γρ": ("g", 1), "γρ.": ("g", 1),
    "kg": ("g", 1000), "κιλό": ("g", 1000), "κιλο": ("g", 1000), "κ": ("g", 1000),
    "ml": ("ml", 1),
    "l": ("ml", 1000), "lt": ("ml", 1000), "λίτρο": ("ml", 1000), "λιτρο": ("ml", 1000),
    "pcs": ("pcs", 1), "τεμ": ("pcs", 1), "τεμ.": ("pcs", 1), "pc": ("pcs", 1),
}


def unit_base(unit: str) -> tuple[str, float]:
    key = (unit or "pcs").strip().lower()
    if key not in UNITS:
        raise ValueError(f"Άγνωστη μονάδα: {unit!r} (δεκτές: kg, g, l, ml, τεμ)")
    return UNITS[key]


def to_base_qty(qty: float, unit: str) -> tuple[float, str]:
    base, factor = unit_base(unit)
    return qty * factor, base
