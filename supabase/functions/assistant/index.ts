// Καταλαβαίνει εντολές σε φυσική γλώσσα ("η φέτα πήγε 13,50", "βάλε το souvlaki 15 ευρώ")
// και επιστρέφει ενέργειες για την εφαρμογή. Χρειάζεται GEMINI_API_KEY (δωρεάν) ή ANTHROPIC_API_KEY.
import Anthropic from "npm:@anthropic-ai/sdk@1.14.0";
import { createClient } from "npm:@supabase/supabase-js@2.119.2";

// ---- Δωρεάν πάροχος: Google Gemini (δωρεάν πλάνο). Προτιμάται όταν υπάρχει το GEMINI_API_KEY. ----
// deno-lint-ignore no-explicit-any
function toGemini(s: any): any {
  if (Array.isArray(s)) return s.map(toGemini);
  if (!s || typeof s !== "object") return s;
  // deno-lint-ignore no-explicit-any
  const o: any = {};
  for (const [k, v] of Object.entries(s)) {
    if (k === "additionalProperties") continue;
    if (k === "type" && typeof v === "string") o.type = v.toUpperCase();
    else if (k === "properties") o.properties = Object.fromEntries(Object.entries(v as object).map(([pk, pv]) => [pk, toGemini(pv)]));
    else o[k] = toGemini(v);
  }
  return o;
}
async function askGemini(key: string, system: string, parts: unknown[], schema: unknown): Promise<unknown> {
  const model = Deno.env.get("GEMINI_MODEL") || "gemini-2.5-flash";
  const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": key },
    body: JSON.stringify({
      systemInstruction: system ? { parts: [{ text: system }] } : undefined,
      contents: [{ role: "user", parts }],
      generationConfig: { responseMimeType: "application/json", responseSchema: toGemini(schema) },
    }),
  });
  if (r.status === 429) throw new GeminiError("Το δωρεάν όριο του Gemini για τώρα εξαντλήθηκε. Δοκίμασε σε λίγο.", 429);
  if (!r.ok && /api.?key|permission|PERMISSION_DENIED|UNAUTHENTICATED/i.test(await r.clone().text())) throw new GeminiError("Το GEMINI_API_KEY δεν είναι σωστό ή δεν επιτρέπεται.", 503);
  if (!r.ok) throw new GeminiError("Σφάλμα του Gemini: " + r.status, 502);
  const j = await r.json();
  const text = (j?.candidates?.[0]?.content?.parts ?? []).map((p: { text?: string }) => p.text ?? "").join("");
  if (!text) throw new GeminiError("Το Gemini δεν έδωσε απάντηση για αυτό.", 422);
  return JSON.parse(text);
}
class GeminiError extends Error { constructor(m: string, public status: number) { super(m); } }

const DAILY_LIMIT = 200;
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

const SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["message", "actions"],
  properties: {
    message: { type: "string" },
    actions: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["kind", "item", "product", "price", "unit", "qty", "supplier", "value"],
        properties: {
          kind: { type: "string", enum: ["ingredient_price", "product_price", "recipe_qty", "recipe_remove", "commission", "target"] },
          item: { type: "string" },
          product: { type: "string" },
          price: { type: "number" },
          unit: { type: "string", enum: ["kg", "g", "l", "ml", "pcs"] },
          qty: { type: "number" },
          supplier: { type: "string" },
          value: { type: "number" },
        },
      },
    },
  },
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "method" }, 405);
  const auth = req.headers.get("Authorization") ?? "";
  const url = Deno.env.get("SUPABASE_URL")!;
  const asUser = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: auth } } });
  const { data: { user } } = await asUser.auth.getUser(auth.replace(/^Bearer\s+/i, ""));
  if (!user) return json({ error: "Χρειάζεται σύνδεση" }, 401);
  const gkey = Deno.env.get("GEMINI_API_KEY");
  const key = Deno.env.get("ANTHROPIC_API_KEY");
  if (!gkey && !key) return json({ error: "Ο βοηθός δεν είναι ενεργός: λείπει το GEMINI_API_KEY (δωρεάν) στο Supabase." }, 503);

  let body: { text?: string; context?: string; today?: string };
  try { body = await req.json(); } catch { return json({ error: "Μη έγκυρο αίτημα" }, 400); }
  const text = String(body.text ?? "").trim().slice(0, 1500);
  const context = String(body.context ?? "").slice(0, 60000);
  if (!text) return json({ error: "Κενό μήνυμα" }, 400);

  const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const day = new Date().toISOString().slice(0, 10);
  const { data: row } = await admin.from("ai_usage").select("n").eq("user_id", user.id).eq("day", day).maybeSingle();
  const used = row?.n ?? 0;
  if (used >= DAILY_LIMIT) return json({ error: "Έφτασες το όριο για σήμερα" }, 429);
  await admin.from("ai_usage").upsert({ user_id: user.id, day, n: used + 1 }, { onConflict: "user_id,day" });

  const system = `Είσαι ο βοηθός μιας εφαρμογής κοστολόγησης εστιατορίου. Ο χρήστης σου γράφει στα ελληνικά τι άλλαξε ή τι θέλει να αλλάξει, και εσύ το μετατρέπεις σε ενέργειες.
Ενέργειες (kind):
- ingredient_price: νέα τιμή αγοράς υλικού. item = ΑΚΡΙΒΩΣ όνομα υλικού από τη λίστα (ή νέο σύντομο ελληνικό όνομα αν δεν υπάρχει), price = € ΧΩΡΙΣ ΦΠΑ ανά unit, supplier αν αναφέρεται αλλιώς "".
- product_price: νέα τιμή πώλησης προϊόντος. product = ΑΚΡΙΒΩΣ όνομα από τη λίστα, price = € ΜΕ ΦΠΑ.
- recipe_qty: αλλαγή ποσότητας υλικού στη συνταγή ενός προϊόντος (για όλη τη συνταγή). product, item, qty, unit.
- recipe_remove: αφαίρεση υλικού από συνταγή. product, item.
- commission: νέα προμήθεια πλατφόρμας delivery, value = %.
- target: νέος στόχος food cost, value = %.
Κανόνες:
- Για σχετικές αλλαγές ("ανέβηκε 10%", "+0,50") υπολόγισε τη νέα τιμή από την τρέχουσα στα δεδομένα.
- Αν ο χρήστης λέει τιμή υλικού με ΦΠΑ ή ανά κιβώτιο/συσκευασία, μετάτρεψε σε ανά kg, l ή τεμάχιο χωρίς ΦΠΑ, αν τα στοιχεία επαρκούν.
- "Όλες οι πίτες", "όλα τα πιάτα" κ.λπ.: μία ενέργεια για κάθε προϊόν που ταιριάζει.
- Αν κάτι είναι διφορούμενο (π.χ. δύο υλικά ταιριάζουν και δεν ξεκαθαρίζει), μην κάνεις ενέργεια γι' αυτό και ρώτα στο message.
- Αν είναι ερώτηση και όχι αλλαγή, απάντησε στο message με βάση τα δεδομένα, χωρίς ενέργειες.
- Τα πεδία που δεν χρειάζονται: "" για κείμενο, 0 για αριθμούς, unit "kg".
- message: μία ή δύο σύντομες προτάσεις στα ελληνικά, στον ενικό, που λένε τι θα αλλάξει ή απαντούν.
Σήμερα: ${String(body.today ?? day).slice(0, 10)}.`;

  if (gkey) {
    try {
      const out = await askGemini(gkey, system, [{ text: `Τα δεδομένα μου:\n${context}\n\nΤο μήνυμά μου: ${text}` }], SCHEMA);
      return json({ ok: true, result: out });
    } catch (e) {
      if (e instanceof GeminiError) return json({ error: e.message }, e.status);
      if (e instanceof SyntaxError) return json({ error: "Η απάντηση δεν ήταν έγκυρη. Δοκίμασε ξανά." }, 502);
      return json({ error: "Κάτι πήγε στραβά" }, 500);
    }
  }
  try {
    const client = new Anthropic({ apiKey: key! });
    const msg = await client.beta.messages.create({
      model: "claude-opus-5-5",
      max_tokens: 16000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      system,
      output_config: { effort: "low", format: { type: "json_schema", schema: SCHEMA } },
      messages: [{ role: "user", content: `Τα δεδομένα μου:\n${context}\n\nΤο μήνυμά μου: ${text}` }],
    });
    if (msg.stop_reason === "refusal") return json({ error: "Δεν μπορώ να βοηθήσω με αυτό" }, 422);
    const out = JSON.parse(msg.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join(""));
    return json({ ok: true, result: out });
  } catch (e) {
    if (e instanceof Anthropic.RateLimitError) return json({ error: "Πολλά αιτήματα. Δοκίμασε σε λίγο." }, 429);
    if (e instanceof Anthropic.AuthenticationError) return json({ error: "Το ANTHROPIC_API_KEY δεν είναι σωστό" }, 503);
    if (e instanceof Anthropic.APIError) return json({ error: "Σφάλμα του Claude API: " + e.status }, 502);
    if (e instanceof SyntaxError) return json({ error: "Η απάντηση δεν ήταν έγκυρη. Δοκίμασε ξανά." }, 502);
    return json({ error: "Κάτι πήγε στραβά" }, 500);
  }
});
