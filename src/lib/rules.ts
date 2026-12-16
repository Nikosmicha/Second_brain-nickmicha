/**
 * Categorisation rules learned from the review queue, and matching of bank lines to invoices.
 * Pure functions, shared by the server and tests.
 */
export interface Rule {
  id: string;
  direction: "income" | "expense";
  match_type: "afm" | "text";
  pattern: string;
  category_id: string;
}

const fold = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toUpperCase();

/** AFM rules win over text rules; among text rules the longest pattern wins. */
export function findRule(
  rules: readonly Rule[],
  item: { direction: "income" | "expense"; afm?: string | null; text?: string | null },
): Rule | null {
  const same = rules.filter((r) => r.direction === item.direction);
  if (item.afm) {
    const byAfm = same.find((r) => r.match_type === "afm" && r.pattern === item.afm);
    if (byAfm) return byAfm;
  }
  if (item.text) {
    const t = fold(item.text);
    const hits = same.filter((r) => r.match_type === "text" && t.includes(fold(r.pattern)));
    hits.sort((a, b) => b.pattern.length - a.pattern.length);
    if (hits[0]) return hits[0];
  }
  return null;
}

export interface MatchCandidate {
  id: string;
  direction: "income" | "expense";
  issue_date: string;
  total_cents: number;
  paid: boolean;
}

/**
 * A bank line matches an invoice when the gross amount is identical, the direction agrees and
 * the payment falls between 10 days before and 90 days after the issue date. Only an unambiguous
 * single match is returned.
 */
export function matchDocument(
  tx: { bookedOn: string; amountCents: number },
  docs: readonly MatchCandidate[],
  taken: ReadonlySet<string> = new Set(),
): string | null {
  const direction = tx.amountCents > 0 ? "income" : "expense";
  const amount = Math.abs(tx.amountCents);
  const t = Date.parse(tx.bookedOn);
  const hits = docs.filter((d) => {
    if (taken.has(d.id) || d.paid || d.direction !== direction || d.total_cents !== amount) return false;
    const days = (t - Date.parse(d.issue_date)) / 86_400_000;
    return days >= -10 && days <= 90;
  });
  return hits.length === 1 ? hits[0].id : null;
}
