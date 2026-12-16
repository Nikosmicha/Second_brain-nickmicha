/**
 * Checks that every euro amount in the assistant's answer was produced by a tool (the
 * deterministic engine) in this turn. Pure, shared by server and tests.
 */
const AMOUNT_RE = /-?\d{1,3}(?:\.\d{3})*(?:,\d{1,2})?\s?€/g;

export function amountsIn(text: string): string[] {
  return (text.match(AMOUNT_RE) ?? []).map(normalizeAmount);
}

export function normalizeAmount(s: string): string {
  // "1.234,50 €" and "1.234,5€" → "1234,50"
  const cleaned = s.replace(/[€\s ]/g, "").replace(/\./g, "");
  const [int, frac = ""] = cleaned.split(",");
  return `${int},${(frac + "00").slice(0, 2)}`;
}

export function ungroundedAmounts(answer: string, toolOutputs: readonly string[]): string[] {
  const allowed = new Set(toolOutputs.flatMap((o) => amountsIn(o)));
  return [...new Set(amountsIn(answer))].filter((a) => !allowed.has(a) && !allowed.has(a.replace(/^-/, "")));
}

/** Document references the model may cite, e.g. [Δ3]. */
export const REF_RE = /\[Δ(\d{1,4})\]/g;
