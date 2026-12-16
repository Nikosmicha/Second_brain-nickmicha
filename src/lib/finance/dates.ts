/** Calendar helpers on ISO dates (YYYY-MM-DD), computed in UTC so time zones never shift a day. */

export type IsoDate = string;

const ISO_RE = /^\d{4}-\d{2}-\d{2}$/;

export function assertIsoDate(d: string): IsoDate {
  if (!ISO_RE.test(d) || Number.isNaN(Date.parse(`${d}T00:00:00Z`))) {
    throw new Error(`invalid ISO date "${d}"`);
  }
  return d;
}

export function parts(d: IsoDate): { y: number; m: number; day: number } {
  assertIsoDate(d);
  return { y: Number(d.slice(0, 4)), m: Number(d.slice(5, 7)), day: Number(d.slice(8, 10)) };
}

export function iso(y: number, m: number, day: number): IsoDate {
  const dt = new Date(Date.UTC(y, m - 1, day));
  return dt.toISOString().slice(0, 10);
}

export function lastDayOfMonth(y: number, m: number): number {
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

export function addMonths(y: number, m: number, delta: number): { y: number; m: number } {
  const idx = y * 12 + (m - 1) + delta;
  return { y: Math.floor(idx / 12), m: (idx % 12) + 1 };
}

export function addDays(d: IsoDate, days: number): IsoDate {
  const { y, m, day } = parts(d);
  return iso(y, m, day + days);
}

export function todayIso(now: Date = new Date()): IsoDate {
  return now.toISOString().slice(0, 10);
}

export interface DateRange {
  from: IsoDate; // inclusive
  to: IsoDate; // inclusive
}

export function inRange(d: IsoDate, r: DateRange): boolean {
  return d >= r.from && d <= r.to;
}

export function monthRange(y: number, m: number): DateRange {
  return { from: iso(y, m, 1), to: iso(y, m, lastDayOfMonth(y, m)) };
}

/** Months elapsed in the fiscal year up to and including the month of `asOf`. */
export function fiscalYearRange(asOf: IsoDate, startMonth: number): DateRange {
  const { y, m } = parts(asOf);
  const startYear = m >= startMonth ? y : y - 1;
  const end = addMonths(startYear, startMonth, 11);
  return { from: iso(startYear, startMonth, 1), to: iso(end.y, end.m, lastDayOfMonth(end.y, end.m)) };
}

export function monthsElapsedInclusive(range: DateRange, asOf: IsoDate): number {
  if (asOf < range.from) return 0;
  const a = parts(range.from);
  const b = parts(asOf < range.to ? asOf : range.to);
  return (b.y - a.y) * 12 + (b.m - a.m) + 1;
}

const MONTHS_EL = ["Ιαν", "Φεβ", "Μαρ", "Απρ", "Μαΐ", "Ιουν", "Ιουλ", "Αυγ", "Σεπ", "Οκτ", "Νοε", "Δεκ"];

export function monthLabel(y: number, m: number): string {
  return `${MONTHS_EL[m - 1]} ${String(y).slice(2)}`;
}

export function formatDateEl(d: IsoDate): string {
  const { y, m, day } = parts(d);
  return `${String(day).padStart(2, "0")}/${String(m).padStart(2, "0")}/${y}`;
}
