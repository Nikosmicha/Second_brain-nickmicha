import "server-only";
import { serverEnv } from "@/lib/env";
import { createAdminClient } from "@/lib/supabase/admin";
import { openSecret, secretContext, type SealedSecret } from "@/lib/crypto/secrets";
import { HttpError } from "@/lib/api/errors";

export type ProviderKind = "gemini" | "anthropic";

export interface Provider {
  kind: ProviderKind;
  apiKey: string;
  model: string;
  /** The user's own key: no shared quota applies. */
  own: boolean;
}

/** Tool definition in a provider-neutral shape (JSON-schema-like, lowercase types). */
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

export async function resolveProvider(userId: string): Promise<Provider> {
  const env = serverEnv();
  const { data } = await createAdminClient()
    .from("user_secrets")
    .select("ai_provider,ciphertext,iv,auth_tag,key_version")
    .eq("user_id", userId)
    .maybeSingle();
  if (data) {
    const apiKey = openSecret(data as SealedSecret, secretContext.aiKey(userId));
    const kind = data.ai_provider as ProviderKind;
    return { kind, apiKey, model: kind === "gemini" ? env.GEMINI_MODEL : env.ANTHROPIC_MODEL, own: true };
  }
  if (env.GEMINI_API_KEY) return { kind: "gemini", apiKey: env.GEMINI_API_KEY, model: env.GEMINI_MODEL, own: false };
  if (env.ANTHROPIC_API_KEY) return { kind: "anthropic", apiKey: env.ANTHROPIC_API_KEY, model: env.ANTHROPIC_MODEL, own: false };
  throw new HttpError(503, "Ο βοηθός AI δεν έχει ρυθμιστεί. Προσθέστε δικό σας κλειδί στις Ρυθμίσεις.", "ai_not_configured");
}

/** Counts one call against the shared daily allowance (own keys are not counted). */
export async function consumeQuota(userId: string, provider: Provider) {
  if (provider.own) return;
  const limit = serverEnv().AI_DAILY_LIMIT;
  const { data, error } = await createAdminClient().rpc("consume_ai_call", { p_user: userId, p_limit: limit });
  if (error) throw new Error(`quota: ${error.message}`);
  if (data === null) {
    throw new HttpError(429, `Φτάσατε το ημερήσιο όριο των ${limit} κλήσεων AI. Δοκιμάστε αύριο ή προσθέστε δικό σας κλειδί.`, "ai_quota");
  }
}

// ------------------------------------------------------------------ Gemini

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
  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(provider.model)}:generateContent`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": provider.apiKey },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(60_000),
  });
  if (res.status === 429) throw new HttpError(429, "Ο πάροχος AI είναι προσωρινά υπερφορτωμένος. Δοκιμάστε σε λίγο.", "ai_rate");
  if (res.status === 400 || res.status === 401 || res.status === 403) {
    const detail = await res.text();
    console.error("[gemini]", res.status, detail.slice(0, 500));
    throw new HttpError(502, "Ο πάροχος AI απέρριψε το αίτημα (έλεγξε το κλειδί και το μοντέλο).", "ai_rejected");
  }
  if (!res.ok) throw new HttpError(502, `Σφάλμα παρόχου AI (${res.status}).`, "ai_error");
  return res.json();
}

// ------------------------------------------------------------------ Anthropic

async function anthropicCall(provider: Provider, body: unknown) {
  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-api-key": provider.apiKey, "anthropic-version": "2023-06-01" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(60_000),
  });
  if (res.status === 429) throw new HttpError(429, "Ο πάροχος AI είναι προσωρινά υπερφορτωμένος. Δοκιμάστε σε λίγο.", "ai_rate");
  if (!res.ok) {
    console.error("[anthropic]", res.status, (await res.text()).slice(0, 500));
    throw new HttpError(502, `Σφάλμα παρόχου AI (${res.status}).`, "ai_error");
  }
  return res.json();
}

// ------------------------------------------------------------------ public API

export interface ChatMessage {
  role: "user" | "assistant";
  content: string;
}

/**
 * Runs a tool-using conversation turn until the model answers in text (max `maxSteps` tool rounds).
 * The model never sees raw database rows, only what the executor returns.
 */
export async function runToolChat(
  provider: Provider,
  opts: { system: string; history: ChatMessage[]; tools: ToolDef[]; execute: ToolExecutor; maxSteps?: number },
): Promise<string> {
  const maxSteps = opts.maxSteps ?? 6;
  if (provider.kind === "gemini") {
    const contents: Array<{ role: string; parts: unknown[] }> = opts.history.map((m) => ({
      role: m.role === "user" ? "user" : "model",
      parts: [{ text: m.content }],
    }));
    for (let step = 0; step <= maxSteps; step++) {
      const json = await geminiCall(provider, {
        systemInstruction: { parts: [{ text: opts.system }] },
        contents,
        tools: [{ functionDeclarations: opts.tools.map((t) => ({ name: t.name, description: t.description, parameters: geminiSchema(t.parameters) })) }],
        generationConfig: { temperature: 0.2, maxOutputTokens: 2048 },
      });
      const content = json?.candidates?.[0]?.content;
      const parts: Array<Record<string, unknown>> = content?.parts ?? [];
      const calls = parts.filter((p) => p.functionCall) as Array<{ functionCall: { name: string; args?: Record<string, unknown>; id?: string } }>;
      if (calls.length === 0 || step === maxSteps) {
        const text = parts.map((p) => (typeof p.text === "string" && !p.thought ? p.text : "")).join("").trim();
        return text || "Δεν μπόρεσα να απαντήσω. Δοκιμάστε να διατυπώσετε αλλιώς την ερώτηση.";
      }
      contents.push({ role: "model", parts }); // keep thought signatures exactly as received
      const responses = [];
      for (const c of calls) {
        const result = await opts.execute(c.functionCall.name, c.functionCall.args ?? {});
        responses.push({ functionResponse: { name: c.functionCall.name, ...(c.functionCall.id ? { id: c.functionCall.id } : {}), response: { result } } });
      }
      contents.push({ role: "user", parts: responses });
    }
  } else {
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
      if (uses.length === 0 || step === maxSteps) {
        const text = blocks.map((b) => (b.type === "text" ? String(b.text) : "")).join("").trim();
        return text || "Δεν μπόρεσα να απαντήσω. Δοκιμάστε να διατυπώσετε αλλιώς την ερώτηση.";
      }
      messages.push({ role: "assistant", content: blocks });
      const results = [];
      for (const u of uses) {
        const result = await opts.execute(u.name, u.input ?? {});
        results.push({ type: "tool_result", tool_use_id: u.id, content: JSON.stringify(result) });
      }
      messages.push({ role: "user", content: results });
    }
  }
  return "Δεν μπόρεσα να απαντήσω.";
}

/** One-shot JSON extraction from an image or PDF. Returns the raw parsed JSON (validate it!). */
export async function extractJsonFromFile(provider: Provider, opts: { prompt: string; mimeType: string; base64: string }): Promise<unknown> {
  let text = "";
  if (provider.kind === "gemini") {
    const json = await geminiCall(provider, {
      contents: [{ role: "user", parts: [{ inlineData: { mimeType: opts.mimeType, data: opts.base64 } }, { text: opts.prompt }] }],
      generationConfig: { temperature: 0, responseMimeType: "application/json", maxOutputTokens: 4096 },
    });
    const parts: Array<Record<string, unknown>> = json?.candidates?.[0]?.content?.parts ?? [];
    text = parts.map((p) => (typeof p.text === "string" && !p.thought ? p.text : "")).join("");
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
  if (start === -1 || end === -1) throw new HttpError(422, "Δεν διάβασα στοιχεία παραστατικού στην εικόνα.", "ocr_empty");
  try {
    return JSON.parse(text.slice(start, end + 1));
  } catch {
    throw new HttpError(422, "Δεν διάβασα στοιχεία παραστατικού στην εικόνα.", "ocr_parse");
  }
}
