import { z } from "zod";
import { route, readJson, dbError } from "@/lib/api/handler";
import { requireMembership } from "@/lib/auth/dal";
import { loadTaxProfiles } from "@/lib/data/ledger";
import { taxProfileSettingsSchema } from "@/lib/finance/tax-profile";
import { badRequest } from "@/lib/api/errors";

type P = { businessId: string };

export const GET = route<P>(async (_req, { params }) => {
  const { supabase } = await requireMembership(params.businessId, "viewer");
  return { versions: await loadTaxProfiles(supabase, params.businessId) };
});

const bodySchema = z.object({
  validFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  settings: taxProfileSettingsSchema,
});

/** Saves a profile version. Same date → replaces that version; new date → applies from then on. */
export const POST = route<P>(async (req, { params }) => {
  const { supabase, business } = await requireMembership(params.businessId, "owner");
  const body = await readJson(req, bodySchema);
  if (body.settings.legalForm !== business.legal_form) throw badRequest("Η νομική μορφή του προφίλ πρέπει να ταιριάζει με της επιχείρησης.");
  const { error } = await supabase
    .from("tax_profiles")
    .upsert({ business_id: params.businessId, valid_from: body.validFrom, settings: body.settings }, { onConflict: "business_id,valid_from" });
  dbError(error);
  return { ok: true };
});
