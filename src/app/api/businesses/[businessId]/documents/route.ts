import { route, readJson, dbError } from "@/lib/api/handler";
import { requireMembership } from "@/lib/auth/dal";
import { DOCUMENT_COLUMNS } from "@/lib/data/ledger";
import { findRule, type Rule } from "@/lib/rules";
import { badRequest } from "@/lib/api/errors";
import { documentInput } from "@/lib/data/schemas";

type P = { businessId: string };

export const GET = route<P>(async (req, { params }) => {
  const { supabase } = await requireMembership(params.businessId, "viewer");
  const url = new URL(req.url);
  const direction = url.searchParams.get("direction");
  const status = url.searchParams.get("status");
  const q = url.searchParams.get("q")?.trim().replace(/[%_,()]/g, "");
  const limit = Math.min(200, Math.max(1, Number(url.searchParams.get("limit")) || 50));
  const offset = Math.max(0, Number(url.searchParams.get("offset")) || 0);
  let query = supabase
    .from("documents")
    .select(DOCUMENT_COLUMNS, { count: "exact" })
    .eq("business_id", params.businessId)
    .order("issue_date", { ascending: false })
    .order("created_at", { ascending: false })
    .range(offset, offset + limit - 1);
  if (direction === "income" || direction === "expense") query = query.eq("direction", direction);
  if (status === "needs_review" || status === "confirmed" || status === "ignored") query = query.eq("status", status);
  else query = query.neq("status", "ignored");
  if (q) query = query.or(`counterparty_name.ilike.%${q}%,description.ilike.%${q}%,number.ilike.%${q}%`);
  const { data, error, count } = await query;
  dbError(error);
  return { documents: data ?? [], total: count ?? 0 };
});


export const POST = route<P>(async (req, { params }) => {
  const { supabase } = await requireMembership(params.businessId, "editor");
  const body = await readJson(req, documentInput);
  if (body.file_path && !body.file_path.startsWith(`${params.businessId}/`)) throw badRequest("Μη έγκυρο αρχείο.");
  let categoryId = body.category_id ?? null;
  if (!categoryId) {
    const { data: rules } = await supabase.from("categorization_rules").select("id,direction,match_type,pattern,category_id").eq("business_id", params.businessId);
    categoryId = findRule((rules ?? []) as Rule[], { direction: body.direction, afm: body.counterparty_afm || null, text: body.counterparty_name })?.category_id ?? null;
  }
  const { confirmed, ...rest } = body;
  const { data, error } = await supabase
    .from("documents")
    .insert({
      ...rest,
      counterparty_afm: body.counterparty_afm ? body.counterparty_afm.toUpperCase() : null,
      business_id: params.businessId,
      category_id: categoryId,
      status: confirmed && categoryId ? "confirmed" : "needs_review",
    })
    .select("id")
    .single();
  dbError(error);
  return { id: data!.id };
});
