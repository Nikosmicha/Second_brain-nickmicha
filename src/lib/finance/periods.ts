import { addMonths, iso, lastDayOfMonth, monthLabel, parts, type DateRange, type IsoDate } from "./dates";
import type { TaxProfileSettings } from "./tax-profile";

export interface VatPeriod extends DateRange {
  key: string; // e.g. 2026-M03 or 2026-Q1
  label: string;
  dueDate: IsoDate;
}

export function vatPeriodFor(date: IsoDate, vat: TaxProfileSettings["vat"]): VatPeriod {
  const { y, m } = parts(date);
  let startMonth: number;
  let months: number;
  let key: string;
  let label: string;
  if (vat.period === "monthly") {
    startMonth = m;
    months = 1;
    key = `${y}-M${String(m).padStart(2, "0")}`;
    label = monthLabel(y, m);
  } else {
    const q = Math.floor((m - 1) / 3);
    startMonth = q * 3 + 1;
    months = 3;
    key = `${y}-Q${q + 1}`;
    label = `${q + 1}ο τρίμηνο ${y}`;
  }
  const end = addMonths(y, startMonth, months - 1);
  const from = iso(y, startMonth, 1);
  const to = iso(end.y, end.m, lastDayOfMonth(end.y, end.m));
  const due = addMonths(end.y, end.m, vat.dueMonthsAfter);
  const dueDay = vat.dueDay === "last" ? lastDayOfMonth(due.y, due.m) : vat.dueDay;
  return { key, label, from, to, dueDate: iso(due.y, due.m, dueDay) };
}

/** VAT periods that overlap a range, in order. */
export function vatPeriodsBetween(range: DateRange, vat: TaxProfileSettings["vat"]): VatPeriod[] {
  const out: VatPeriod[] = [];
  let cursor = range.from;
  for (let guard = 0; guard < 240 && cursor <= range.to; guard++) {
    const p = vatPeriodFor(cursor, vat);
    out.push(p);
    const { y, m } = parts(p.to);
    const next = addMonths(y, m, 1);
    cursor = iso(next.y, next.m, 1);
  }
  return out;
}
