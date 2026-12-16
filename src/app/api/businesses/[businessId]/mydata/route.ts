import { z } from "zod";
import { route, readJson, dbError } from "@/lib/api/handler";
import { requireMembership } from "@/lib/auth/dal";
import { deleteMyDataCredentials, saveMyDataCredentials, testMyDataCredentials } from "@/lib/mydata/sync";
import { serverEnv } from "@/lib/env";
import { badRequest } from "@/lib/api/errors";

type P = { businessId: string };

/** Connection status only. The stored credentials are never returned. */
export const GET = route<P>(async (_req, { params }) => {
  const { supabase } = await requireMembership(params.businessId, "viewer");
  const { data, error } = await supabase.rpc("integration_status", { p_business: params.businessId });
  dbError(error);
  const row = (data ?? []).find((r: { provider: string }) => r.provider === "mydata") ?? null;
  return { connected: !!row, status: row };
});

const credsSchema = z.object({
  userId: z.string().trim().min(1).max(100),
  subscriptionKey: z.string().trim().min(10).max(200),
});

export const PUT = route<P>(async (req, { params }) => {
  await requireMembership(params.businessId, "owner");
  const creds = await readJson(req, credsSchema);
  const env = serverEnv().MYDATA_ENV;
  try {
    await testMyDataCredentials(creds, env);
  } catch {
    throw badRequest("Η ΑΑΔΕ δεν δέχτηκε τα στοιχεία. Ελέγξτε το όνομα χρήστη και το κλειδί (subscription key) του myDATA REST API.");
  }
  await saveMyDataCredentials(params.businessId, creds, env);
  return { ok: true };
});

export const DELETE = route<P>(async (_req, { params }) => {
  await requireMembership(params.businessId, "owner");
  await deleteMyDataCredentials(params.businessId);
  return { ok: true };
});
