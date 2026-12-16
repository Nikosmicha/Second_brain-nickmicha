import { route } from "@/lib/api/handler";
import { getSessionUser, hasAppAccess } from "@/lib/auth/dal";
import { createUserClient } from "@/lib/supabase/server";
import { unauthorized } from "@/lib/api/errors";
import { serverEnv } from "@/lib/env";

export const GET = route(async () => {
  const user = await getSessionUser();
  if (!user) throw unauthorized();
  const access = await hasAppAccess(user);
  const supabase = await createUserClient();
  const { data: ownKey } = await supabase.rpc("my_ai_key");
  const env = serverEnv();
  return {
    user: { id: user.id, email: user.email, isAdmin: user.isAdmin },
    access,
    ai: {
      ownKeyProvider: (ownKey as string | null) ?? null,
      sharedAvailable: !!(env.GEMINI_API_KEY || env.ANTHROPIC_API_KEY),
      sharedProvider: env.GEMINI_API_KEY ? "gemini" : env.ANTHROPIC_API_KEY ? "anthropic" : null,
      dailyLimit: env.AI_DAILY_LIMIT,
    },
  };
});
