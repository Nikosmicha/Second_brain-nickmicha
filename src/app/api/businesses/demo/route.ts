import { route } from "@/lib/api/handler";
import { requireAppUser } from "@/lib/auth/dal";
import { createUserClient } from "@/lib/supabase/server";
import { createDemoBusiness } from "@/lib/demo/seed";

export const POST = route(async () => {
  await requireAppUser();
  const supabase = await createUserClient();
  const id = await createDemoBusiness(supabase);
  return { id };
});
