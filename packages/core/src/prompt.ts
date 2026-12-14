import type { SearchHit } from "./search-index";

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

/**
 * Qwen models use the ChatML format. An empty <think></think> block right
 * after the assistant tag switches "thinking" off, which is much faster on CPU.
 */
export function buildChatMlPrompt(messages: ChatMessage[], options: { thinking?: boolean } = {}): string {
  const turns = messages.map((m) => `<|im_start|>${m.role}\n${m.content}<|im_end|>\n`).join("");
  const opening = options.thinking ? "<|im_start|>assistant\n" : "<|im_start|>assistant\n<think>\n\n</think>\n\n";
  return turns + opening;
}

/** Removes any <think>…</think> section (also an unfinished one while streaming). */
export function stripThinking(text: string): string {
  return text.replace(/<think>[\s\S]*?(<\/think>\s*|$)/g, "").replace(/^\s+/, "");
}

export interface ContextSource {
  n: number;
  path: string;
  title: string;
  text: string;
}

/**
 * Picks note excerpts for "answer from my notes", numbered [1], [2]… so the
 * model can cite them. Stays under `budgetChars` (small models, small context).
 */
export function assembleNotesContext(
  hits: Array<Pick<SearchHit, "path" | "title">>,
  contents: Map<string, string>,
  budgetChars = 6000,
  maxSources = 4,
): ContextSource[] {
  const sources: ContextSource[] = [];
  let used = 0;
  for (const hit of hits) {
    if (sources.length >= maxSources) break;
    const content = contents.get(hit.path);
    if (!content) continue;
    const room = budgetChars - used;
    if (room < 200) break;
    const text = content.length > room ? `${content.slice(0, room)}…` : content;
    sources.push({ n: sources.length + 1, path: hit.path, title: hit.title, text });
    used += text.length;
  }
  return sources;
}

export const SYSTEM_PROMPT_EL =
  "Είσαι ο βοηθός της εφαρμογής Second Brain. Απαντάς σύντομα και καθαρά, στη γλώσσα της ερώτησης.";

export function buildNotesQuestion(question: string, sources: ContextSource[]): ChatMessage[] {
  if (sources.length === 0) {
    return [
      { role: "system", content: SYSTEM_PROMPT_EL },
      {
        role: "user",
        content: `Δεν βρέθηκαν σχετικές σημειώσεις. Πες ότι δεν βρήκες κάτι στις σημειώσεις και μην επινοήσεις απάντηση.\n\nΕρώτηση: ${question}`,
      },
    ];
  }
  const block = sources.map((s) => `[${s.n}] ${s.title}\n${s.text}`).join("\n\n---\n\n");
  return [
    {
      role: "system",
      content: `${SYSTEM_PROMPT_EL} Απάντα ΜΟΝΟ από τις παρακάτω σημειώσεις και βάλε παραπομπές όπως [1]. Αν η απάντηση δεν υπάρχει στις σημειώσεις, πες το.`,
    },
    { role: "user", content: `Σημειώσεις:\n\n${block}\n\nΕρώτηση: ${question}` },
  ];
}
