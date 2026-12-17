/**
 * AI calls made straight from this device to the provider, with the user's own key.
 * Nothing goes through our server. Gemini (free key from Google AI Studio) or Anthropic.
 */
export type ProviderKind = "gemini" | "anthropic";

export interface Provider {
  kind: ProviderKind;
  apiKey: string;
  model: string;
}

export const DEFAULT_MODELS: Record<ProviderKind, string> = {
  gemini: "gemini-flash-latest",
  anthropic: "claude-haiku-5-5",
};

export class AiError extends Error {}

export interface ToolDef {
  name: string;
  description: string;
  parameters: {
    type: "object";
    properties: Record<string, { type: "string" | "integer" | "boolean"; description: string; enum?: string[] }>;
    required?: string[];
  };
}

export type ToolExecutor = (name: string, args: Record<string, unknown>) => Promise<unknown>;

export interface ChatMessage {
  role: "user" | "assistant";
  content: string;
}

function geminiSchema(p: ToolDef["parameters"]) {
  return {
    type: "OBJECT",
    properties: Object.fromEntries(
      Object.entries(p.properties).map(([k, v]) => [k, { type: v.type.toUpperCase(), description: v.description, ...(v.enum ? { enum: v.enum } : {}) }]),
    ),
    required: p.required ?? [],
  };
}

async function geminiCall(provider: Provider, body: unknown) {
  let res: Response;
  try {
    res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(provider.model)}:generateContent`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": provider.apiKey },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(90_000),
    });
  } catch {
    throw new AiError("Δεν υπάρχει σύνδεση με τον πάροχο AI. Έλεγξε το internet.");
  }
  if (res.status === 429) throw new AiError("Ο πάροχος AI είναι προσωρινά υπερφορτωμένος ή φτάσατε το δωρεάν όριο. Δοκίμασε σε λίγο.");
  if (res.status === 400 || res.status === 401 || res.status === 403) throw new AiError("Ο πάροχος AI απέρριψε το κλειδί ή το μοντέλο. Έλεγξέ τα στις Ρυθμίσεις.");
  if (!res.ok) throw new AiError(`Σφάλμα παρόχου AI (${res.status}).`);
  return res.json();
}

async function anthropicCall(provider: Provider, body: unknown) {
  let res: Response;
  try {
    res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": provider.apiKey,
        "anthropic-version": "2023-06-01",
        "anthropic-dangerous-direct-browser-access": "true",
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(90_000),
    });
  } catch {
    throw new AiError("Δεν υπάρχει σύνδεση με τον πάροχο AI. Έλεγξε το internet.");
  }
  if (res.status === 429) throw new AiError("Ο πάροχος AI είναι προσωρινά υπερφορτωμένος. Δοκίμασε σε λίγο.");
  if (res.status === 401 || res.status === 403) throw new AiError("Ο πάροχος AI απέρριψε το κλειδί. Έλεγξέ το στις Ρυθμίσεις.");
  if (!res.ok) throw new AiError(`Σφάλμα παρόχου AI (${res.status}).`);
  return res.json();
}

const textOfGemini = (parts: Array<Record<string, unknown>>) => parts.map((p) => (typeof p.text === "string" && !p.thought ? p.text : "")).join("").trim();

/** One assistant turn with tools, until the model answers in text. */
export async function runToolChat(
  provider: Provider,
  opts: { system: string; history: ChatMessage[]; tools: ToolDef[]; execute: ToolExecutor; maxSteps?: number },
): Promise<string> {
  const maxSteps = opts.maxSteps ?? 6;
  const fallback = "Δεν μπόρεσα να απαντήσω. Δοκίμασε να διατυπώσεις αλλιώς την ερώτηση.";
  if (provider.kind === "gemini") {
    const contents: Array<{ role: string; parts: unknown[] }> = opts.history.map((m) => ({ role: m.role === "user" ? "user" : "model", parts: [{ text: m.content }] }));
    for (let step = 0; step <= maxSteps; step++) {
      const json = await geminiCall(provider, {
        systemInstruction: { parts: [{ text: opts.system }] },
        contents,
        tools: [{ functionDeclarations: opts.tools.map((t) => ({ name: t.name, description: t.description, parameters: geminiSchema(t.parameters) })) }],
        generationConfig: { temperature: 0.2, maxOutputTokens: 2048 },
      });
      const parts: Array<Record<string, unknown>> = json?.candidates?.[0]?.content?.parts ?? [];
      const calls = parts.filter((p) => p.functionCall) as Array<{ functionCall: { name: string; args?: Record<string, unknown>; id?: string } }>;
      if (calls.length === 0 || step === maxSteps) return textOfGemini(parts) || fallback;
      contents.push({ role: "model", parts }); // thought signatures go back exactly as received
      const responses = [];
      for (const c of calls) {
        const result = await opts.execute(c.functionCall.name, c.functionCall.args ?? {});
        responses.push({ functionResponse: { name: c.functionCall.name, ...(c.functionCall.id ? { id: c.functionCall.id } : {}), response: { result } } });
      }
      contents.push({ role: "user", parts: responses });
    }
    return fallback;
  }
  const messages: Array<{ role: string; content: unknown }> = opts.history.map((m) => ({ role: m.role, content: m.content }));
  for (let step = 0; step <= maxSteps; step++) {
    const json = await anthropicCall(provider, {
      model: provider.model,
      max_tokens: 2048,
      system: opts.system,
      tools: opts.tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.parameters })),
      messages,
    });
    const blocks: Array<Record<string, unknown>> = json?.content ?? [];
    const uses = blocks.filter((b) => b.type === "tool_use") as Array<{ id: string; name: string; input: Record<string, unknown> }>;
    if (uses.length === 0 || step === maxSteps) return blocks.map((b) => (b.type === "text" ? String(b.text) : "")).join("").trim() || fallback;
    messages.push({ role: "assistant", content: blocks });
    const results = [];
    for (const u of uses) results.push({ type: "tool_result", tool_use_id: u.id, content: JSON.stringify(await opts.execute(u.name, u.input ?? {})) });
    messages.push({ role: "user", content: results });
  }
  return fallback;
}

/** Reads a photo/PDF into JSON (validate the result!). */
export async function extractJsonFromFile(provider: Provider, opts: { prompt: string; mimeType: string; base64: string }): Promise<unknown> {
  let text = "";
  if (provider.kind === "gemini") {
    const json = await geminiCall(provider, {
      contents: [{ role: "user", parts: [{ inlineData: { mimeType: opts.mimeType, data: opts.base64 } }, { text: opts.prompt }] }],
      generationConfig: { temperature: 0, responseMimeType: "application/json", maxOutputTokens: 4096 },
    });
    text = textOfGemini(json?.candidates?.[0]?.content?.parts ?? []);
  } else {
    const source =
      opts.mimeType === "application/pdf"
        ? { type: "document", source: { type: "base64", media_type: opts.mimeType, data: opts.base64 } }
        : { type: "image", source: { type: "base64", media_type: opts.mimeType, data: opts.base64 } };
    const json = await anthropicCall(provider, {
      model: provider.model,
      max_tokens: 4096,
      messages: [{ role: "user", content: [source, { type: "text", text: `${opts.prompt}\nΑπάντησε μόνο με JSON.` }] }],
    });
    text = (json?.content ?? []).map((b: Record<string, unknown>) => (b.type === "text" ? String(b.text) : "")).join("");
  }
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start === -1 || end === -1) throw new AiError("Δεν διάβασα στοιχεία παραστατικού στην εικόνα.");
  try {
    return JSON.parse(text.slice(start, end + 1));
  } catch {
    throw new AiError("Δεν διάβασα στοιχεία παραστατικού στην εικόνα.");
  }
}
