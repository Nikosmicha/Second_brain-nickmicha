/**
 * Money helpers. All amounts are integer cents (euro * 100) so that sums are exact.
 * Rates are integer basis points (2400 = 24%).
 */

export type Cents = number;
export type BasisPoints = number;

export function assertCents(value: number, label = "amount"): Cents {
  if (!Number.isSafeInteger(value)) {
    throw new Error(`${label} must be an integer number of cents, got ${value}`);
  }
  return value;
}

export function sumCents(values: readonly Cents[]): Cents {
  let total = 0;
  for (const v of values) total += assertCents(v);
  return total;
}

/**
 * Apply a basis-point rate to an amount, rounding half away from zero to the cent.
 * Uses integer arithmetic only.
 */
export function applyRate(amount: Cents, rate: BasisPoints): Cents {
  assertCents(amount);
  if (!Number.isSafeInteger(rate)) throw new Error(`rate must be integer basis points, got ${rate}`);
  const product = amount * rate; // safe for amounts up to ~9e11 cents at rate 10000
  const sign = product < 0 ? -1 : 1;
  const abs = Math.abs(product);
  const q = Math.floor(abs / 10000);
  const r = abs % 10000;
  return sign * (r * 2 >= 10000 ? q + 1 : q) || 0;
}

/** Convert a euro string/number like "1.234,56" or "1234.56" or 1234.56 to cents. */
export function toCents(input: string | number): Cents {
  if (typeof input === "number") {
    if (!Number.isFinite(input)) throw new Error(`invalid amount ${input}`);
    return Math.round(input * 100) || 0;
  }
  const parsed = parseAmount(input);
  if (parsed === null) throw new Error(`invalid amount "${input}"`);
  return parsed;
}

/**
 * Parse an amount written in Greek ("1.234,56", "-12,5", "12,50 €") or international
 * ("1,234.56", "1234.56") notation. Returns cents or null when it is not a number.
 */
export function parseAmount(raw: string): Cents | null {
  let s = raw.replace(/[€\s ]/g, "").replace(/EUR/i, "");
  if (s === "") return null;
  let negative = false;
  if (s.startsWith("(") && s.endsWith(")")) {
    negative = true;
    s = s.slice(1, -1);
  }
  if (s.endsWith("-")) {
    negative = true;
    s = s.slice(0, -1);
  }
  if (s.startsWith("-")) {
    negative = !negative;
    s = s.slice(1);
  } else if (s.startsWith("+")) {
    s = s.slice(1);
  }
  if (!/^[\d.,]+$/.test(s)) return null;
  const hasComma = s.includes(",");
  const hasDot = s.includes(".");
  let decimalSep: "," | "." | null = null;
  if (hasComma && hasDot) {
    decimalSep = s.lastIndexOf(",") > s.lastIndexOf(".") ? "," : ".";
  } else if (hasComma || hasDot) {
    const sep = hasComma ? "," : ".";
    const parts = s.split(sep);
    // A single separator followed by 1-2 digits is a decimal point; otherwise thousands.
    if (parts.length === 2 && parts[1].length > 0 && parts[1].length <= 2) decimalSep = sep;
  }
  let intPart = s;
  let fracPart = "";
  if (decimalSep) {
    const idx = s.lastIndexOf(decimalSep);
    intPart = s.slice(0, idx);
    fracPart = s.slice(idx + 1);
  }
  intPart = intPart.replace(/[.,]/g, "");
  if (fracPart.includes(",") || fracPart.includes(".")) return null;
  if (!/^\d*$/.test(intPart) || !/^\d*$/.test(fracPart)) return null;
  if (intPart === "" && fracPart === "") return null;
  const cents = Number(intPart || "0") * 100 + Number((fracPart + "00").slice(0, 2));
  return negative ? -cents : cents;
}

const eur = new Intl.NumberFormat("el-GR", { style: "currency", currency: "EUR" });
const eurCompact = new Intl.NumberFormat("el-GR", {
  style: "currency",
  currency: "EUR",
  maximumFractionDigits: 0,
});

export function formatEUR(cents: Cents, opts?: { compact?: boolean }): string {
  return (opts?.compact ? eurCompact : eur).format(cents / 100);
}

export function formatRate(rate: BasisPoints): string {
  const pct = rate / 100;
  return `${Number.isInteger(pct) ? pct : pct.toFixed(2).replace(".", ",")}%`;
}
