import { route, dbError } from "@/lib/api/handler";
import { requireAppUser } from "@/lib/auth/dal";
import { createUserClient } from "@/lib/supabase/server";
import { loadLedger } from "@/lib/data/ledger";
import { overview } from "@/lib/finance/engine";
import { todayIso } from "@/lib/finance/dates";

/**
 * All of the user's businesses side by side. Additive figures are summed; taxes are shown per
 * business because each legal entity is taxed on its own.
 */
export const GET = route(async () => {
  const user = await requireAppUser();
  const supabase = await createUserClient();
  const { data, error } = await supabase.from("business_members").select("role, businesses!inner(id,name,legal_form,is_demo)").eq("user_id", user.id);
  dbError(error);
  const today = todayIso();
  const items = await Promise.all(
    (data ?? []).map(async (m) => {
      const b = m.businesses as unknown as { id: string; name: string; legal_form: string; is_demo: boolean };
      const { input } = await loadLedger(supabase, b.id, today);
      const o = overview(input);
      return {
        id: b.id,
        name: b.name,
        legalForm: b.legal_form,
        isDemo: b.is_demo,
        revenueCents: o.revenueCents,
        expensesCents: o.expensesCents,
        operatingProfitCents: o.operatingProfitCents,
        estimatedTaxCents: o.tax.totalCents,
        socialSecurityAccruedCents: o.socialSecurityAccruedCents,
        netProfitCents: o.netProfitCents,
        bankBalanceCents: o.bankBalanceCents,
        vatOwedCents: o.vat.openOwedCents,
        availableCashCents: o.availableCashCents,
        needsReviewCount: o.needsReviewCount,
      };
    }),
  );
  const sum = (k: keyof (typeof items)[number]) => items.reduce((s, i) => s + (i[k] as number), 0);
  return {
    asOf: today,
    businesses: items,
    totals: {
      revenueCents: sum("revenueCents"),
      expensesCents: sum("expensesCents"),
      operatingProfitCents: sum("operatingProfitCents"),
      netProfitCents: sum("netProfitCents"),
      bankBalanceCents: sum("bankBalanceCents"),
      availableCashCents: sum("availableCashCents"),
      needsReviewCount: sum("needsReviewCount"),
    },
  };
});
