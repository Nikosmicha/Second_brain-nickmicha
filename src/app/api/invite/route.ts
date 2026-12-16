import { z } from "zod";
import { route, readJson, dbError } from "@/lib/api/handler";
import { requireUser } from "@/lib/auth/dal";
import { createUserClient } from "@/lib/supabase/server";
import { badRequest } from "@/lib/api/errors";

const schema = z.object({ code: z.string().trim().min(4).max(40) });

export const POST = route(async (req) => {
  await requireUser();
  const { code } = await readJson(req, schema);
  const supabase = await createUserClient();
  const { data, error } = await supabase.rpc("redeem_invite", { p_code: code });
  dbError(error);
  if (!data) throw badRequest("Ο κωδικός δεν είναι έγκυρος ή έχει ήδη χρησιμοποιηθεί.");
  return { ok: true };
});
