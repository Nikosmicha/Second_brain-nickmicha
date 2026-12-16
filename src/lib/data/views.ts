import "server-only";
import { cashForecast, monthlySeries, overview, type OverviewInput } from "@/lib/finance/engine";

/** The overview payload sent to the dashboard: numbers stay in cents, formatting happens in the UI. */
export function overviewPayload(input: OverviewInput) {
  const o = overview(input);
  const f = cashForecast(input);
  return {
    asOf: o.asOf,
    fiscalYear: o.fiscalYear,
    revenueCents: o.revenueCents,
    expensesCents: o.expensesCents,
    operatingProfitCents: o.operatingProfitCents,
    socialSecurityAccruedCents: o.socialSecurityAccruedCents,
    taxableProfitCents: o.taxableProfitCents,
    estimatedTaxCents: o.tax.totalCents,
    incomeTaxCents: o.tax.incomeTaxCents,
    distributionTaxCents: o.tax.distributionTaxCents,
    netProfitCents: o.netProfitCents,
    bankBalanceCents: o.bankBalanceCents,
    hasBankData: o.hasBankData,
    deductions: o.deductions,
    availableCashCents: o.availableCashCents,
    vatCurrent: { label: o.vat.current.label, dueDate: o.vat.current.dueDate, owedCents: o.vat.openOwedCents, creditCents: o.vat.creditCents },
    needsReviewCount: o.needsReviewCount,
    series: monthlySeries(input.docs, input.settings, input.asOf, 6),
    forecast: { startBalanceCents: f.startBalanceCents, horizons: f.horizons, assumptions: f.assumptions, upcoming: f.events.slice(0, 8) },
  };
}

export type OverviewPayload = ReturnType<typeof overviewPayload>;
