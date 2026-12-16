import { route, readJson, dbError } from "@/lib/api/handler";
import { requireMembership } from "@/lib/auth/dal";
import { DOCUMENT_COLUMNS } from "@/lib/data/ledger";
import { notFound } from "@/lib/api/errors";
import { documentPatch } from "@/lib/data/schemas";

type P = { businessId: string; documentId: string };

export const GET = route<P>(async (_req, { params }) => {
  const { supabase } = await requireMembership(params.businessId, "viewer");
  const { data, error } = await supabase
    .from("documents")
    .select(DOCUMENT_COLUMNS)
    .eq("business_id", params.businessId)
    .eq("id", params.documentId)
    .maybeSingle();
  if (error || !data) throw notFound("Το παραστατικό δεν βρέθηκε");
  let fileUrl: string | null = null;
  if (data.file_path) {
    const { data: signed } = await supabase.storage.from("documents").createSignedUrl(data.file_path, 300);
    fileUrl = signed?.signedUrl ?? null;
  }
  return { document: data, fileUrl };
});

export const PATCH = route<P>(async (req, { params }) => {
  const { supabase } = await requireMembership(params.businessId, "editor");
  const body = await readJson(req, documentPatch);
  const { confirmed, ...rest } = body;
  const update: Record<string, unknown> = { ...rest };
  if (confirmed !== undefined) update.status = confirmed ? "confirmed" : "needs_review";
  const { data, error } = await supabase
    .from("documents")
    .update(update)
    .eq("business_id", params.businessId)
    .eq("id", params.documentId)
    .select("id");
  dbError(error);
  if (!data?.length) throw notFound("Το παραστατικό δεν βρέθηκε");
  return { ok: true };
});

export const DELETE = route<P>(async (_req, { params }) => {
  const { supabase } = await requireMembership(params.businessId, "editor");
  const { data, error } = await supabase
    .from("documents")
    .delete()
    .eq("business_id", params.businessId)
    .eq("id", params.documentId)
    .select("file_path");
  dbError(error);
  if (!data?.length) throw notFound("Το παραστατικό δεν βρέθηκε");
  if (data[0].file_path) await supabase.storage.from("documents").remove([data[0].file_path]);
  return { ok: true };
});
