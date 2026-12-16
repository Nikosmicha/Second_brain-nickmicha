import { z } from "zod";
import { route, readJson, dbError } from "@/lib/api/handler";
import { requireAppUser } from "@/lib/auth/dal";
import { createUserClient } from "@/lib/supabase/server";
import { presetFor } from "@/lib/finance/presets";
import { LEGAL_FORMS, taxProfileSettingsSchema } from "@/lib/finance/tax-profile";
import { saveMyDataCredentials, testMyDataCredentials } from "@/lib/mydata/sync";
import { badRequest } from "@/lib/api/errors";
import { serverEnv } from "@/lib/env";

export const GET = route(async () => {
  const user = await requireAppUser();
  const supabase = await createUserClient();
  const { data, error } = await supabase
    .from("business_members")
    .select("role, businesses!inner(id,name,afm,legal_form,is_demo,created_at)")
    .eq("user_id", user.id);
  dbError(error);
  const businesses = (data ?? [])
    .map((m) => ({ ...(m.businesses as unknown as { id: string; name: string; afm: string | null; legal_form: string; is_demo: boolean; created_at: string }), role: m.role }))
    .sort((a, b) => a.created_at.localeCompare(b.created_at));
  return { businesses };
});

const createSchema = z.object({
  name: z.string().trim().min(1).max(120),
  afm: z
    .string()
    .trim()
    .regex(/^\d{9}$/, "Ο ΑΦΜ έχει 9 ψηφία")
    .or(z.literal(""))
    .nullable()
    .optional(),
  legalForm: z.enum(LEGAL_FORMS),
  vatRegime: z.enum(["normal", "exempt"]),
  vatPeriod: z.enum(["monthly", "quarterly"]),
  socialSecurityMonthlyCents: z.number().int().min(0).max(10_000_000).default(0),
  settings: taxProfileSettingsSchema.optional(),
  mydata: z.object({ userId: z.string().trim().min(1).max(100), subscriptionKey: z.string().trim().min(10).max(200) }).optional(),
});

export const POST = route(async (req) => {
  await requireAppUser();
  const body = await readJson(req, createSchema);
  const settings =
    body.settings ??
    presetFor(body.legalForm, { vatRegime: body.vatRegime, vatPeriod: body.vatPeriod, socialSecurityMonthlyCents: body.socialSecurityMonthlyCents });
  if (settings.legalForm !== body.legalForm) throw badRequest("Η νομική μορφή δεν ταιριάζει με το φορολογικό προφίλ.");
  const supabase = await createUserClient();
  if (body.mydata) {
    try {
      await testMyDataCredentials(body.mydata, serverEnv().MYDATA_ENV);
    } catch {
      throw badRequest("Η σύνδεση με το myDATA απέτυχε. Ελέγξτε το όνομα χρήστη και το κλειδί, ή συνεχίστε χωρίς σύνδεση.");
    }
  }
  const { data, error } = await supabase.rpc("create_business", {
    p_name: body.name,
    p_afm: body.afm || null,
    p_legal_form: body.legalForm,
    p_tax_settings: settings,
  });
  dbError(error);
  const id = data as string;
  if (body.mydata) await saveMyDataCredentials(id, body.mydata, serverEnv().MYDATA_ENV);
  return { id };
});
