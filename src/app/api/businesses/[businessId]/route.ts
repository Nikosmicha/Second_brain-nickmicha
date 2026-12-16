import { z } from "zod";
import { route, readJson, dbError } from "@/lib/api/handler";
import { requireMembership } from "@/lib/auth/dal";
import { LEGAL_FORMS } from "@/lib/finance/tax-profile";
import { createAdminClient } from "@/lib/supabase/admin";

type P = { businessId: string };

export const GET = route<P>(async (_req, { params }) => {
  const { business, role } = await requireMembership(params.businessId, "viewer");
  return { business, role };
});

const patchSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  afm: z.string().trim().regex(/^\d{9}$/).or(z.literal("")).optional(),
  legal_form: z.enum(LEGAL_FORMS).optional(),
});

export const PATCH = route<P>(async (req, { params }) => {
  const { supabase } = await requireMembership(params.businessId, "owner");
  const body = await readJson(req, patchSchema);
  const update = { ...body, ...(body.afm !== undefined ? { afm: body.afm || null } : {}) };
  const { error } = await supabase.from("businesses").update(update).eq("id", params.businessId);
  dbError(error);
  return { ok: true };
});

export const DELETE = route<P>(async (_req, { params }) => {
  const { supabase } = await requireMembership(params.businessId, "owner");
  // Remove uploaded files first (storage rows do not cascade).
  const admin = createAdminClient();
  const { data: files } = await admin.storage.from("documents").list(params.businessId, { limit: 1000 });
  if (files?.length) await admin.storage.from("documents").remove(files.map((f) => `${params.businessId}/${f.name}`));
  const { error } = await supabase.from("businesses").delete().eq("id", params.businessId);
  dbError(error);
  return { ok: true };
});
