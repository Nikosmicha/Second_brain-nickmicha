/**
 * Turns a bank statement export (CSV or spreadsheet rows) into normalized transactions.
 * Works with Greek bank exports: Greek headers, dd/mm/yyyy dates, "1.234,56" amounts,
 * and either one signed amount column or separate debit/credit columns.
 */
import { parseAmount } from "@/lib/finance/money";

export interface StatementRow {
  bookedOn: string; // ISO
  description: string;
  amountCents: number; // positive = money in
}

export interface ColumnMap {
  date: number;
  description: number;
  amount?: number;
  debit?: number;
  credit?: number;
  /** Some banks export unsigned amounts with a separate Χ/Π (debit/credit) marker column. */
  sign?: number;
}

export interface ParsedStatement {
  rows: StatementRow[];
  columns: ColumnMap;
  headerRow: number;
  skipped: number;
}

const norm = (s: unknown) =>
  String(s ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .trim();

const DATE_KEYS = ["ημερομηνια", "ημ/νια", "ημνια", "ημ.", "date", "valeur", "ημερομηνια κινησης", "ημερομηνια συναλλαγης"];
const DESC_KEYS = ["περιγραφη", "αιτιολογια", "description", "details", "λεπτομερειες", "περιγραφη κινησης", "συναλλαγη"];
const AMOUNT_KEYS = ["ποσο", "amount", "ποσο κινησης", "ποσο συναλλαγης"];
const DEBIT_KEYS = ["χρεωση", "debit", "αναληψη", "χρεωσεις"];
const CREDIT_KEYS = ["πιστωση", "credit", "καταθεση", "πιστωσεις"];
const SIGN_KEYS = ["χ/π", "χρεωση/πιστωση", "πρoσημο", "προσημο", "dc", "d/c"];

function findCol(header: string[], keys: string[], exclude: Set<number>): number | undefined {
  for (let i = 0; i < header.length; i++) {
    if (exclude.has(i)) continue;
    const h = header[i];
    if (keys.some((k) => h === k)) return i;
  }
  for (let i = 0; i < header.length; i++) {
    if (exclude.has(i)) continue;
    const h = header[i];
    if (h && keys.some((k) => h.includes(k))) return i;
  }
  return undefined;
}

export function detectColumns(rows: unknown[][]): { columns: ColumnMap; headerRow: number } | null {
  for (let r = 0; r < Math.min(rows.length, 30); r++) {
    const header = rows[r].map(norm);
    const used = new Set<number>();
    const sign = findCol(header, SIGN_KEYS, used);
    if (sign !== undefined) used.add(sign);
    const date = findCol(header, DATE_KEYS, used);
    if (date === undefined) continue;
    used.add(date);
    const description = findCol(header, DESC_KEYS, used);
    if (description === undefined) continue;
    used.add(description);
    const debit = findCol(header, DEBIT_KEYS, used);
    if (debit !== undefined) used.add(debit);
    const credit = findCol(header, CREDIT_KEYS, used);
    if (credit !== undefined) used.add(credit);
    const amount = findCol(header, AMOUNT_KEYS, used);
    if (amount === undefined && (debit === undefined || credit === undefined)) continue;
    return { columns: { date, description, amount, debit, credit, sign }, headerRow: r };
  }
  return null;
}

export function parseDate(raw: unknown): string | null {
  if (raw instanceof Date && !Number.isNaN(raw.getTime())) {
    return new Date(Date.UTC(raw.getFullYear(), raw.getMonth(), raw.getDate())).toISOString().slice(0, 10);
  }
  const s = String(raw ?? "").trim();
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  let y: number, mo: number, d: number;
  if (m) {
    [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  } else {
    m = s.match(/^(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{2,4})/);
    if (!m) return null;
    [d, mo, y] = [Number(m[1]), Number(m[2]), Number(m[3])];
    if (y < 100) y += 2000;
  }
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCMonth() !== mo - 1) return null;
  return dt.toISOString().slice(0, 10);
}

function amountOf(cell: unknown): number | null {
  if (typeof cell === "number") return Number.isFinite(cell) ? Math.round(cell * 100) : null;
  const s = String(cell ?? "").trim();
  if (!s) return null;
  return parseAmount(s);
}

export function parseStatement(rows: unknown[][], columns?: ColumnMap, headerRow?: number): ParsedStatement {
  let cols = columns;
  let hr = headerRow ?? -1;
  if (!cols) {
    const detected = detectColumns(rows);
    if (!detected) throw new Error("Δεν αναγνωρίστηκαν στήλες ημερομηνίας, περιγραφής και ποσού.");
    cols = detected.columns;
    hr = detected.headerRow;
  }
  const out: StatementRow[] = [];
  let skipped = 0;
  for (let r = hr + 1; r < rows.length; r++) {
    const row = rows[r];
    if (!row || row.every((c) => String(c ?? "").trim() === "")) continue;
    const date = parseDate(row[cols.date]);
    let amount: number | null = null;
    if (cols.amount !== undefined) {
      amount = amountOf(row[cols.amount]);
      if (amount !== null && cols.sign !== undefined) {
        const marker = norm(row[cols.sign]);
        if (marker.startsWith("χ") || marker.startsWith("d")) amount = -Math.abs(amount);
        else if (marker.startsWith("π") || marker.startsWith("c")) amount = Math.abs(amount);
      }
    } else {
      const debit = amountOf(row[cols.debit!]) ?? 0;
      const credit = amountOf(row[cols.credit!]) ?? 0;
      amount = debit === 0 && credit === 0 ? null : Math.abs(credit) - Math.abs(debit);
    }
    const description = String(row[cols.description] ?? "").replace(/\s+/g, " ").trim().slice(0, 500);
    if (!date || amount === null || amount === 0) {
      skipped++;
      continue;
    }
    out.push({ bookedOn: date, description, amountCents: amount });
  }
  return { rows: out, columns: cols, headerRow: hr, skipped };
}
