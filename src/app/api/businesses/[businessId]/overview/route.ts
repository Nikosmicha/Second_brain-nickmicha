import { route } from "@/lib/api/handler";
import { requireMembership } from "@/lib/auth/dal";
import { loadLedger } from "@/lib/data/ledger";
import { overviewPayload } from "@/lib/data/views";
import { todayIso } from "@/lib/finance/dates";

type P = { businessId: string };

export const GET = route<P>(async (_req, { params }) => {
  const { supabase, business } = await requireMembership(params.businessId, "viewer");
  const { input, profile } = await loadLedger(supabase, params.businessId, todayIso());
  return {
    businessId: business.id,
    vatRegime: profile.settings.vat.regime,
    sourceNote: profile.settings.sourceNote,
    ...overviewPayload(input),
  };
});
