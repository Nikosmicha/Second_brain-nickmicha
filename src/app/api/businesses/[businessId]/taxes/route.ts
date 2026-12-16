import { route } from "@/lib/api/handler";
import { requireMembership } from "@/lib/auth/dal";
import { loadLedger } from "@/lib/data/ledger";
import { overview } from "@/lib/finance/engine";
import { addMonths, iso, lastDayOfMonth, parts, todayIso } from "@/lib/finance/dates";

type P = { businessId: string };

export const GET = route<P>(async (_req, { params }) => {
  const { supabase } = await requireMembership(params.businessId, "viewer");
  const today = todayIso();
  const { input, profile } = await loadLedger(supabase, params.businessId, today);
  const o = overview(input);
  const s = profile.settings;

  const deadlines: Array<{ date: string; label: string; amountCents: number | null; kind: string }> = [];
  for (const p of o.vat.periods) {
    if (p.period.dueDate >= today) deadlines.push({ date: p.period.dueDate, label: `Δήλωση ΦΠΑ ${p.period.label}`, amountCents: p.outstandingCents, kind: "vat" });
  }
  if (s.socialSecurityMonthlyCents > 0) {
    const { y, m } = parts(today);
    for (let i = 0; i < 3; i++) {
      const t = addMonths(y, m, i);
      deadlines.push({ date: iso(t.y, t.m, lastDayOfMonth(t.y, t.m)), label: "Εισφορές ΕΦΚΑ", amountCents: s.socialSecurityMonthlyCents, kind: "social_security" });
    }
  }
  deadlines.sort((a, b) => a.date.localeCompare(b.date));

  return {
    asOf: today,
    profile: { validFrom: profile.validFrom, settings: s },
    vat: {
      exempt: s.vat.regime === "exempt",
      period: s.vat.period,
      current: o.vat.current,
      openOwedCents: o.vat.openOwedCents,
      creditCents: o.vat.creditCents,
      periods: o.vat.periods.map((p) => ({
        key: p.period.key,
        label: p.period.label,
        from: p.period.from,
        to: p.period.to,
        dueDate: p.period.dueDate,
        outputVatCents: p.outputVatCents,
        inputVatCents: p.inputVatCents,
        nonDeductibleVatCents: p.nonDeductibleVatCents,
        carriedInCents: p.carriedInCents,
        owedCents: p.owedCents,
        paidCents: p.paidCents,
        outstandingCents: p.outstandingCents,
      })),
    },
    incomeTax: {
      ...o.tax,
      fiscalYear: o.fiscalYear,
      operatingProfitCents: o.operatingProfitCents,
      socialSecurityAccruedCents: o.socialSecurityAccruedCents,
      prepaymentRateBp: s.prepaymentRateBp,
    },
    piggyBank: {
      totalCents: o.deductions.reduce((sum, d) => sum + d.amountCents, 0),
      deductions: o.deductions,
    },
    deadlines,
  };
});
