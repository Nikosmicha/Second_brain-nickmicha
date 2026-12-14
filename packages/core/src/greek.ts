/**
 * Accent- and case-insensitive text for search.
 *
 * SQLite FTS5 (unicode61, even with remove_diacritics 2) does not fold Greek
 * accents: "σωματειο" does not find "Σωματείο". So we normalize ourselves,
 * the same way for indexed text and for queries:
 * NFD → drop combining marks (τόνος, διαλυτικά) → lowercase → final ς to σ.
 */
export function normalizeForSearch(text: string): string {
  return text.normalize("NFD").replace(/\p{M}+/gu, "").toLowerCase().replace(/ς/g, "σ");
}

const WORD = /[\p{L}\p{N}]+/gu;

export function searchTerms(query: string): string[] {
  return normalizeForSearch(query).match(WORD) ?? [];
}

/**
 * Greek is heavily inflected (προσωπικότητα / προσωπικότητας / προσωπικοτήτων),
 * so each word becomes a prefix query on its stem.
 */
export function termPrefix(term: string): string {
  if (/^\p{N}+$/u.test(term)) return term;
  if (term.length <= 4) return term;
  const cut = term.length >= 8 ? 3 : 2;
  return term.slice(0, Math.max(4, term.length - cut));
}

/** Common Greek/English words that carry no meaning for retrieval (already normalized). */
const STOPWORDS = new Set([
  "και", "του", "τησ", "των", "τον", "την", "τουσ", "τισ", "στο", "στη", "στην", "στον", "στα", "στισ", "στουσ",
  "για", "απο", "με", "σε", "που", "ποιο", "ποια", "ποιοσ", "ποιεσ", "ποιοι", "πωσ", "τι", "ενα", "μια", "εναν",
  "ενασ", "ειναι", "δεν", "θα", "να", "οι", "τα", "το", "η", "ο", "αυτο", "αυτη", "αυτα", "ποσα", "ποσο", "ποσοι",
  "ποσεσ", "ποτε", "πριν", "μετα", "ειμαι", "εχει", "εχω", "μου", "σου", "μασ", "σασ", "ή",
  "the", "and", "of", "to", "is", "are", "what", "how", "a", "an", "in", "on", "for", "with", "do", "does",
]);

/**
 * Builds an FTS5 MATCH expression, or null when the query has no words.
 * - "all": every word must appear (search box).
 * - "any": any meaningful word may appear, best matches first (questions to the AI).
 */
export function buildFtsQuery(query: string, mode: "all" | "any" = "all"): string | null {
  let terms = searchTerms(query);
  if (mode === "any") {
    const meaningful = terms.filter((t) => !STOPWORDS.has(t) && (t.length >= 3 || /^\p{N}+$/u.test(t)));
    if (meaningful.length > 0) terms = meaningful;
  }
  if (terms.length === 0) return null;
  const unique = [...new Set(terms.map((t) => `"${termPrefix(t)}"*`))];
  return unique.join(mode === "any" ? " OR " : " ");
}

export interface SnippetPart {
  text: string;
  hit: boolean;
}

/**
 * A short excerpt of the ORIGINAL text (with accents) around the first match,
 * with every matched word marked as a hit.
 */
export function makeSnippet(original: string, query: string, radius = 70): SnippetPart[] {
  const prefixes = searchTerms(query).map(termPrefix);
  if (prefixes.length === 0) return [{ text: original.slice(0, radius * 2), hit: false }];

  // Map every normalized character back to its original index.
  let normalized = "";
  const origIndex: number[] = [];
  for (let i = 0; i < original.length; ) {
    const cp = original.codePointAt(i) ?? 0;
    const ch = String.fromCodePoint(cp);
    const n = normalizeForSearch(ch);
    for (let k = 0; k < n.length; k++) origIndex.push(i);
    normalized += n;
    i += ch.length;
  }
  origIndex.push(original.length);

  const hits: Array<[number, number]> = [];
  for (const m of normalized.matchAll(WORD)) {
    const word = m[0];
    const prefix = prefixes.find((p) => word.startsWith(p));
    if (!prefix || m.index === undefined) continue;
    const start = origIndex[m.index] ?? 0;
    const end = origIndex[m.index + word.length] ?? original.length;
    hits.push([start, end]);
  }
  if (hits.length === 0) return [{ text: original.slice(0, radius * 2), hit: false }];

  const first = hits[0]![0];
  let from = Math.max(0, first - radius);
  let to = Math.min(original.length, first + radius * 2);
  // Do not cut words in half.
  while (from > 0 && /\S/.test(original[from - 1] ?? "")) from--;
  while (to < original.length && /\S/.test(original[to] ?? "")) to++;

  const parts: SnippetPart[] = [];
  let cursor = from;
  for (const [s, e] of hits) {
    if (e <= from || s >= to || s < cursor) continue;
    if (s > cursor) parts.push({ text: original.slice(cursor, s), hit: false });
    parts.push({ text: original.slice(s, e), hit: true });
    cursor = e;
  }
  if (cursor < to) parts.push({ text: original.slice(cursor, to), hit: false });
  if (from > 0) parts.unshift({ text: "…", hit: false });
  if (to < original.length) parts.push({ text: "…", hit: false });
  return parts.map((p) => ({ ...p, text: p.hit ? p.text : p.text.replace(/\s+/g, " ") }));
}
