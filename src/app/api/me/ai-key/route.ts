import { z } from "zod";
import { route, readJson, dbError } from "@/lib/api/handler";
import { requireAppUser } from "@/lib/auth/dal";
import { createAdminClient } from "@/lib/supabase/admin";
import { sealSecret, secretContext } from "@/lib/crypto/secrets";

const schema = z.object({
  provider: z.enum(["gemini", "anthropic"]),
  apiKey: z.string().trim().min(20).max(300),
});

/** Stores the user's own AI key, encrypted. It is never sent back to the browser. */
export const PUT = route(async (req) => {
  const user = await requireAppUser();
  const body = await readJson(req, schema);
  const sealed = sealSecret(body.apiKey, secretContext.aiKey(user.id));
  const { error } = await createAdminClient()
    .from("user_secrets")
    .upsert({ user_id: user.id, ai_provider: body.provider, ...sealed, updated_at: new Date().toISOString() }, { onConflict: "user_id" });
  dbError(error);
  return { ok: true };
});

export const DELETE = route(async () => {
  const user = await requireAppUser();
  dbError((await createAdminClient().from("user_secrets").delete().eq("user_id", user.id)).error);
  return { ok: true };
});
