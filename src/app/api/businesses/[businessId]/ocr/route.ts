import { randomUUID } from "node:crypto";
import { route } from "@/lib/api/handler";
import { requireMembership } from "@/lib/auth/dal";
import { badRequest } from "@/lib/api/errors";
import { consumeQuota, extractJsonFromFile, resolveProvider } from "@/lib/ai/providers";
import { OCR_PROMPT, validateOcr } from "@/lib/ai/ocr";

type P = { businessId: string };

const ALLOWED = new Map([
  ["image/jpeg", "jpg"],
  ["image/png", "png"],
  ["image/webp", "webp"],
  ["application/pdf", "pdf"],
]);
const MAX_BYTES = 8 * 1024 * 1024;

export const maxDuration = 60;

/**
 * Reads a photo or PDF of a document. The file is stored in the business's private folder and
 * the AI's reading is returned as a draft the user confirms; nothing is booked automatically.
 */
export const POST = route<P>(async (req, { params }) => {
  const { supabase, user, business } = await requireMembership(params.businessId, "editor");
  const form = await req.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File)) throw badRequest("Δεν στάλθηκε αρχείο.");
  const ext = ALLOWED.get(file.type);
  if (!ext) throw badRequest("Υποστηρίζονται φωτογραφίες JPG/PNG/WEBP και PDF.");
  if (file.size > MAX_BYTES) throw badRequest("Το αρχείο ξεπερνά τα 8 MB.");
  const bytes = Buffer.from(await file.arrayBuffer());

  const provider = await resolveProvider(user.id);
  await consumeQuota(user.id, provider);

  const path = `${params.businessId}/${randomUUID()}.${ext}`;
  const upload = await supabase.storage.from("documents").upload(path, bytes, { contentType: file.type, upsert: false });
  if (upload.error) throw new Error(`upload: ${upload.error.message}`);

  const raw = await extractJsonFromFile(provider, { prompt: OCR_PROMPT, mimeType: file.type, base64: bytes.toString("base64") });
  const draft = validateOcr(raw, business.afm);
  return { draft, filePath: path };
});
