// Διαβάζει φωτογραφία ή PDF τιμολογίου / τιμοκαταλόγου προμηθευτή και επιστρέφει τις γραμμές ως JSON.
// Χρειάζεται ένα secret στο Supabase (Edge Functions → Secrets): GEMINI_API_KEY (δωρεάν, προτιμάται) ή ANTHROPIC_API_KEY.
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

const DAILY_LIMIT = 40;
const MAX_B64 = 9_000_000; // ~6.5 MB αρχείο
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

const UNIT = { type: "string", enum: ["kg", "g", "l", "ml", "pcs"] };
const SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["doc_type", "supplier", "date", "number", "lines", "notes"],
  properties: {
    doc_type: { type: "string", enum: ["invoice", "price_list", "receipt", "other"] },
    supplier: { type: "string" },
    date: { type: "string" },
    number: { type: "string" },
    notes: { type: "string" },
    lines: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["name", "item", "qty", "unit", "unit_price", "vat"],
        properties: {
          name: { type: "string" },
          item: { type: "string" },
          qty: { type: "number" },
          unit: UNIT,
          unit_price: { type: "number" },
          vat: { type: "number" },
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
  if (!gkey && !key) return json({ error: "Η ανάγνωση φωτογραφιών δεν είναι ενεργή: λείπει το GEMINI_API_KEY (δωρεάν) στο Supabase." }, 503);

  let body: { data?: string; media_type?: string; items?: { name: string; unit: string }[]; vats?: number[]; today?: string };
  try { body = await req.json(); } catch { return json({ error: "Μη έγκυρο αίτημα" }, 400); }
  const data = String(body.data ?? "");
  const media = String(body.media_type ?? "");
  if (!data || data.length > MAX_B64) return json({ error: "Το αρχείο λείπει ή είναι πολύ μεγάλο" }, 400);
  if (!["image/jpeg", "image/png", "image/webp", "image/gif", "application/pdf"].includes(media)) return json({ error: "Υποστηρίζονται φωτογραφίες και PDF" }, 400);

  // Όριο ανά χρήστη και ημέρα
  const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const day = new Date().toISOString().slice(0, 10);
  const { data: row } = await admin.from("ai_usage").select("n").eq("user_id", user.id).eq("day", day).maybeSingle();
  const used = row?.n ?? 0;
  if (used >= DAILY_LIMIT) return json({ error: `Έφτασες το όριο των ${DAILY_LIMIT} φωτογραφιών για σήμερα` }, 429);
  await admin.from("ai_usage").upsert({ user_id: user.id, day, n: used + 1 }, { onConflict: "user_id,day" });

  const items = (body.items ?? []).slice(0, 400).map((i) => `${String(i.name).slice(0, 80)} (${String(i.unit).slice(0, 4)})`);
  const vats = (body.vats ?? [24, 13, 6, 0]).filter((v) => typeof v === "number").slice(0, 8);
  const prompt = `Αυτό είναι ένα έγγραφο προμηθευτή εστιατορίου (τιμολόγιο, δελτίο, απόδειξη ή τιμοκατάλογος). Μπορεί να είναι στα ελληνικά, ιταλικά ή αγγλικά.
Βγάλε κάθε γραμμή προϊόντος με την τιμή της.

Κανόνες:
- name: το όνομα όπως είναι γραμμένο στο έγγραφο.
- item: αν η γραμμή είναι ένα από τα υλικά που ήδη έχω (λίστα παρακάτω, ακόμα κι αν είναι σε άλλη γλώσσα ή γραμμένο αλλιώς), βάλε ΑΚΡΙΒΩΣ εκείνο το όνομα. Αλλιώς ένα σύντομο ελληνικό όνομα υλικού.
- unit: kg, g, l, ml ή pcs. Προτίμησε kg/l όταν η τιμή είναι ανά κιλό ή λίτρο. Αν η τιμή είναι ανά κιβώτιο ή συσκευασία με γνωστό περιεχόμενο (π.χ. 6 x 1 l, 10 kg), μετάτρεψε ώστε unit_price να είναι ανά kg, l ή τεμάχιο και qty η συνολική ποσότητα σε αυτή τη μονάδα.
- unit_price: τιμή ανά μονάδα ΧΩΡΙΣ ΦΠΑ, μετά από εκπτώσεις της γραμμής. Αν το έγγραφο δίνει μόνο τιμές με ΦΠΑ, αφαίρεσε τον ΦΠΑ.
- qty: η ποσότητα που αγοράστηκε (0 σε τιμοκατάλογο ή αν δεν φαίνεται).
- vat: ο συντελεστής ΦΠΑ της γραμμής σε %. Συνήθεις τιμές: ${vats.join(", ")}. Αν δεν φαίνεται, ο πιο πιθανός για το είδος.
- supplier: η επωνυμία του προμηθευτή (όχι του πελάτη). date: YYYY-MM-DD ή "" αν δεν φαίνεται (σήμερα είναι ${String(body.today ?? day).slice(0, 10)}). number: αριθμός παραστατικού ή "".
- Μην βάζεις γραμμές για μεταφορικά, εγγυοδοσία, ή σύνολα. Μην επινοείς τιμές που δεν φαίνονται: παράλειψε τη γραμμή και γράψ' το στο notes.
- notes: σύντομα στα ελληνικά, μόνο αν κάτι ήταν δυσανάγνωστο ή αβέβαιο, αλλιώς "".

Υλικά που έχω ήδη:
${items.join("\n") || "(κανένα ακόμα)"}`;

  const source = { type: "base64" as const, media_type: media as "image/jpeg", data };
  const block = media === "application/pdf"
    ? { type: "document" as const, source: { type: "base64" as const, media_type: "application/pdf" as const, data } }
    : { type: "image" as const, source };

  if (gkey) {
    try {
      const out = await askGemini(gkey, "", [{ inline_data: { mime_type: media, data } }, { text: prompt }], SCHEMA);
      return json({ ok: true, result: out, remaining: DAILY_LIMIT - used - 1 });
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
      output_config: { effort: "medium", format: { type: "json_schema", schema: SCHEMA } },
      messages: [{ role: "user", content: [block, { type: "text", text: prompt }] }],
    });
    if (msg.stop_reason === "refusal") return json({ error: "Δεν μπόρεσα να διαβάσω αυτό το έγγραφο" }, 422);
    const text = msg.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("");
    const out = JSON.parse(text);
    return json({ ok: true, result: out, remaining: DAILY_LIMIT - used - 1 });
  } catch (e) {
    if (e instanceof Anthropic.RateLimitError) return json({ error: "Πολλά αιτήματα. Δοκίμασε σε λίγο." }, 429);
    if (e instanceof Anthropic.AuthenticationError) return json({ error: "Το ANTHROPIC_API_KEY δεν είναι σωστό" }, 503);
    if (e instanceof Anthropic.APIError) return json({ error: "Σφάλμα του Claude API: " + e.status }, 502);
    if (e instanceof SyntaxError) return json({ error: "Η απάντηση δεν ήταν έγκυρη. Δοκίμασε ξανά." }, 502);
    return json({ error: "Κάτι πήγε στραβά" }, 500);
  }
});
