/**
 * Parser for myDATA (AADE) RequestDocs / RequestTransmittedDocs XML responses.
 * Follows the element names of the published myDATA REST API documentation (RequestedDoc,
 * invoicesDoc/invoice, invoiceHeader, invoiceDetails, invoiceSummary, continuationToken).
 */
import { XMLParser } from "fast-xml-parser";
import { toCents } from "@/lib/finance/money";

/** myDATA vatCategory code → rate in basis points (code table published by AADE). */
export const MYDATA_VAT_CATEGORY_BP: Record<number, number> = {
  1: 2400,
  2: 1300,
  3: 600,
  4: 1700,
  5: 900,
  6: 400,
  7: 0,
  8: 0,
};

const CREDIT_TYPES = new Set(["5.1", "5.2", "11.4"]);
/** Types the recipient transmits for its own expenses. */
const RECIPIENT_EXPENSE_TYPES = /^(13|14|15|16)\./;

export interface MyDataInvoice {
  mark: string;
  direction: "income" | "expense";
  docType: string;
  series: string | null;
  number: string | null;
  issueDate: string;
  counterpartyAfm: string | null;
  counterpartyName: string | null;
  netCents: number;
  vatCents: number;
  vatBreakdown: Array<{ rateBp: number; netCents: number; vatCents: number }>;
}

export interface MyDataPage {
  invoices: MyDataInvoice[];
  cancelledMarks: string[];
  next: { partitionKey: string; rowKey: string } | null;
}

const parser = new XMLParser({
  ignoreAttributes: true,
  removeNSPrefix: true,
  parseTagValue: false,
  trimValues: true,
  isArray: (name) => ["invoice", "invoiceDetails", "cancelledInvoice"].includes(name),
});

const text = (v: unknown): string | null => {
  if (v === undefined || v === null) return null;
  const s = String(v).trim();
  return s === "" ? null : s;
};

function cents(v: unknown): number {
  const s = text(v);
  return s ? toCents(Number(s)) : 0;
}

export function parseMyDataResponse(xml: string, side: "received" | "transmitted"): MyDataPage {
  const root = parser.parse(xml);
  const doc = root.RequestedDoc ?? root.requestedDoc ?? root;
  const invoices: MyDataInvoice[] = [];
  const list: Array<Record<string, unknown>> = doc?.invoicesDoc?.invoice ?? [];
  for (const inv of list) {
    const header = (inv.invoiceHeader ?? {}) as Record<string, unknown>;
    const summary = (inv.invoiceSummary ?? {}) as Record<string, unknown>;
    const docType = text(header.invoiceType) ?? "";
    const mark = text(inv.mark);
    const issueDate = text(header.issueDate);
    if (!mark || !issueDate) continue;
    const sign = CREDIT_TYPES.has(docType) ? -1 : 1;
    const party = (side === "received" ? inv.issuer : inv.counterpart) as Record<string, unknown> | undefined;
    const direction: "income" | "expense" = side === "received" || RECIPIENT_EXPENSE_TYPES.test(docType) ? "expense" : "income";

    const byRate = new Map<number, { netCents: number; vatCents: number }>();
    for (const line of (inv.invoiceDetails ?? []) as Array<Record<string, unknown>>) {
      const net = cents(line.netValue);
      const vat = cents(line.vatAmount);
      const code = Number(text(line.vatCategory) ?? "0");
      const rate = MYDATA_VAT_CATEGORY_BP[code] ?? (net !== 0 ? Math.round((vat * 10000) / net) : 0);
      const acc = byRate.get(rate) ?? { netCents: 0, vatCents: 0 };
      acc.netCents += net;
      acc.vatCents += vat;
      byRate.set(rate, acc);
    }
    const netTotal = text(summary.totalNetValue) !== null ? cents(summary.totalNetValue) : [...byRate.values()].reduce((s, x) => s + x.netCents, 0);
    const vatTotal = text(summary.totalVatAmount) !== null ? cents(summary.totalVatAmount) : [...byRate.values()].reduce((s, x) => s + x.vatCents, 0);

    invoices.push({
      mark,
      direction,
      docType,
      series: text(header.series),
      number: text(header.aa),
      issueDate: issueDate.slice(0, 10),
      counterpartyAfm: text(party?.vatNumber),
      counterpartyName: text(party?.name),
      netCents: sign * netTotal,
      vatCents: sign * vatTotal,
      vatBreakdown: [...byRate.entries()].map(([rateBp, v]) => ({ rateBp, netCents: sign * v.netCents, vatCents: sign * v.vatCents })),
    });
  }
  const cancelled: Array<Record<string, unknown>> = doc?.cancelledInvoicesDoc?.cancelledInvoice ?? [];
  const cancelledMarks = cancelled.map((c) => text(c.invoiceMark)).filter((x): x is string => !!x);
  const token = doc?.continuationToken as Record<string, unknown> | undefined;
  const pk = text(token?.nextPartitionKey);
  const rk = text(token?.nextRowKey);
  return { invoices, cancelledMarks, next: pk && rk ? { partitionKey: pk, rowKey: rk } : null };
}
