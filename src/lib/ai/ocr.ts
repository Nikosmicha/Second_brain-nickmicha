/**
 * Validation of what the AI read from a photo/PDF of an invoice. The model only transcribes
 * text; every amount is parsed and cross-checked here, deterministically.
 */
import { z } from "zod";
import { applyRate, parseAmount } from "@/lib/finance/money";
import { parseDate } from "@/lib/bank/statement";

export const OCR_PROMPT = `Διάβασε το ελληνικό παραστατικό (τιμολόγιο, απόδειξη ή πιστωτικό) της εικόνας.
Αντέγραψε ΜΟΝΟ ό,τι είναι τυπωμένο. Μην υπολογίζεις τίποτα και μην μαντεύεις· όπου κάτι δεν φαίνεται βάλε null.
Τα ποσά γράψ' τα ως κείμενο ακριβώς όπως εμφανίζονται (π.χ. "1.234,56").
Επέστρεψε JSON με τη μορφή:
{
  "issuer_name": string|null, "issuer_afm": string|null,
  "recipient_name": string|null, "recipient_afm": string|null,
  "doc_kind": "invoice"|"receipt"|"credit_note"|"other",
  "series": string|null, "number": string|null, "issue_date": string|null,
  "mark": string|null,
  "lines": [{"description": string|null, "net": string|null, "vat_rate_percent": string|null, "vat": string|null}],
  "total_net": string|null, "total_vat": string|null, "total_gross": string|null,
  "description": string|null
}`;

const nullableStr = z.union([z.string(), z.number()]).nullable().optional().transform((v) => (v === undefined || v === null ? null : String(v).trim() || null));

export const ocrRawSchema = z.object({
  issuer_name: nullableStr,
  issuer_afm: nullableStr,
  recipient_name: nullableStr,
  recipient_afm: nullableStr,
  doc_kind: z.string().nullable().optional(),
  series: nullableStr,
  number: nullableStr,
  issue_date: nullableStr,
  mark: nullableStr,
  lines: z
    .array(z.object({ description: nullableStr, net: nullableStr, vat_rate_percent: nullableStr, vat: nullableStr }))
    .nullable()
    .optional()
    .transform((v) => v ?? []),
  total_net: nullableStr,
  total_vat: nullableStr,
  total_gross: nullableStr,
  description: nullableStr,
});

export interface OcrDraft {
  direction: "income" | "expense";
  doc_type: string;
  series: string | null;
  number: string | null;
  issue_date: string | null;
  counterparty_afm: string | null;
  counterparty_name: string | null;
  description: string | null;
  mark: string | null;
  net_cents: number | null;
  vat_cents: number | null;
  vat_breakdown: Array<{ rateBp: number; netCents: number; vatCents: number }>;
  warnings: string[];
  /** True when every check passed and the totals reconcile. */
  confident: boolean;
}

const afmOf = (s: string | null) => {
  const digits = (s ?? "").replace(/^EL|^GR/i, "").replace(/\D/g, "");
  return digits.length === 9 ? digits : null;
};

export function validateOcr(raw: unknown, businessAfm: string | null): OcrDraft {
  const r = ocrRawSchema.parse(raw);
  const warnings: string[] = [];
  const issuerAfm = afmOf(r.issuer_afm);
  const recipientAfm = afmOf(r.recipient_afm);
  const income = !!businessAfm && issuerAfm === businessAfm;
  const credit = r.doc_kind === "credit_note";
  const sign = credit ? -1 : 1;

  const lines = r.lines
    .map((l) => {
      const net = l.net ? parseAmount(l.net) : null;
      const vat = l.vat ? parseAmount(l.vat) : null;
      const rateNum = l.vat_rate_percent ? Number(String(l.vat_rate_percent).replace(",", ".").replace("%", "")) : NaN;
      return { net, vat, rateBp: Number.isFinite(rateNum) ? Math.round(rateNum * 100) : null };
    })
    .filter((l) => l.net !== null);

  const totalNet = r.total_net ? parseAmount(r.total_net) : null;
  const totalVat = r.total_vat ? parseAmount(r.total_vat) : null;
  const totalGross = r.total_gross ? parseAmount(r.total_gross) : null;

  let net = totalNet ?? (lines.length ? lines.reduce((s, l) => s + (l.net ?? 0), 0) : null);
  let vat = totalVat ?? (lines.length && lines.every((l) => l.vat !== null) ? lines.reduce((s, l) => s + (l.vat ?? 0), 0) : null);
  if (net === null && totalGross !== null && vat !== null) net = totalGross - vat;
  if (vat === null && totalGross !== null && net !== null) vat = totalGross - net;

  if (net === null || vat === null) warnings.push("Δεν διαβάστηκαν καθαρά τα ποσά· συμπληρώστε τα.");
  if (net !== null && vat !== null && totalGross !== null && Math.abs(net + vat - totalGross) > 1) {
    warnings.push("Καθαρό + ΦΠΑ δεν ισούται με το σύνολο του παραστατικού.");
  }
  if (lines.length && totalNet !== null) {
    const sumNet = lines.reduce((s, l) => s + (l.net ?? 0), 0);
    if (Math.abs(sumNet - totalNet) > lines.length) warnings.push("Οι γραμμές δεν αθροίζουν στο καθαρό σύνολο.");
  }
  const breakdown: OcrDraft["vat_breakdown"] = [];
  for (const l of lines) {
    if (l.rateBp === null || l.net === null) continue;
    const expected = applyRate(l.net, l.rateBp);
    if (l.vat !== null && Math.abs(expected - l.vat) > 2) warnings.push(`Ο ΦΠΑ μιας γραμμής δεν ταιριάζει με συντελεστή ${l.rateBp / 100}%.`);
    const existing = breakdown.find((b) => b.rateBp === l.rateBp);
    const lineVat = l.vat ?? expected;
    if (existing) {
      existing.netCents += sign * l.net;
      existing.vatCents += sign * lineVat;
    } else breakdown.push({ rateBp: l.rateBp, netCents: sign * l.net, vatCents: sign * lineVat });
  }
  const date = r.issue_date ? parseDate(r.issue_date) : null;
  if (!date) warnings.push("Δεν διαβάστηκε η ημερομηνία έκδοσης.");
  const counterpartyAfm = income ? recipientAfm : issuerAfm;
  if (!counterpartyAfm) warnings.push("Δεν διαβάστηκε ΑΦΜ αντισυμβαλλόμενου.");
  if (businessAfm && !income && recipientAfm && recipientAfm !== businessAfm) {
    warnings.push("Ο ΑΦΜ λήπτη δεν είναι ο ΑΦΜ της επιχείρησης· ελέγξτε ότι το παραστατικό αφορά αυτή την επιχείρηση.");
  }
  const mark = r.mark && /^\d{6,20}$/.test(r.mark.replace(/\s/g, "")) ? r.mark.replace(/\s/g, "") : null;

  return {
    direction: income ? "income" : "expense",
    doc_type: credit ? "credit_note" : r.doc_kind === "receipt" ? "receipt" : "invoice",
    series: r.series?.slice(0, 50) ?? null,
    number: r.number?.slice(0, 50) ?? null,
    issue_date: date,
    counterparty_afm: counterpartyAfm,
    counterparty_name: (income ? r.recipient_name : r.issuer_name)?.slice(0, 200) ?? null,
    description: r.description?.slice(0, 500) ?? null,
    mark,
    net_cents: net === null ? null : sign * net,
    vat_cents: vat === null ? null : sign * vat,
    vat_breakdown: breakdown,
    warnings,
    confident: warnings.length === 0,
  };
}
