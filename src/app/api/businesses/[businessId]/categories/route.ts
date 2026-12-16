import { route } from "@/lib/api/handler";
import { requireMembership } from "@/lib/auth/dal";
import { loadCategories } from "@/lib/data/ledger";

type P = { businessId: string };

export const GET = route<P>(async (_req, { params }) => {
  const { supabase } = await requireMembership(params.businessId, "viewer");
  return { categories: await loadCategories(supabase, params.businessId) };
});
