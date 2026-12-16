import type { LegalForm, TaxProfileSettings } from "./tax-profile";

/**
 * Starting values offered in the onboarding wizard. They are DATA, copied into the
 * business's own tax profile, where the user can change every number. The engine never
 * reads this file. Review them each year; they are not tax advice.
 */
export const PRESET_YEAR = 2026;

const SOURCE =
  "Αρχικές τιμές της εφαρμογής για το 2026 (ενδεικτικές). Ελέγξτε τις με τον λογιστή σας και αλλάξτε τες εδώ αν διαφέρουν.";

const VAT_MAINLAND = {
  rateOptionsBp: [2400, 1300, 600, 0],
  defaultRateBp: 2400,
  dueMonthsAfter: 1,
  dueDay: "last" as const,
};

const INDIVIDUAL_BRACKETS = [
  { upToCents: 1_000_000, rateBp: 900 },
  { upToCents: 2_000_000, rateBp: 2000 },
  { upToCents: 3_000_000, rateBp: 2600 },
  { upToCents: 4_000_000, rateBp: 3400 },
  { upToCents: 6_000_000, rateBp: 3900 },
  { upToCents: null, rateBp: 4400 },
];

export function presetFor(
  legalForm: LegalForm,
  opts: { vatRegime?: "normal" | "exempt"; vatPeriod?: "monthly" | "quarterly"; socialSecurityMonthlyCents?: number } = {},
): TaxProfileSettings {
  const vat = {
    ...VAT_MAINLAND,
    regime: opts.vatRegime ?? "normal",
    period: opts.vatPeriod ?? (legalForm === "ae" ? "monthly" : "quarterly"),
  } as TaxProfileSettings["vat"];
  const base = {
    legalForm,
    vat,
    socialSecurityMonthlyCents: opts.socialSecurityMonthlyCents ?? 0,
    socialSecurityDeductible: true,
    fiscalYearStartMonth: 1,
    sourceNote: SOURCE,
  };
  if (legalForm === "individual") {
    return {
      ...base,
      incomeTax: { method: "progressive", brackets: INDIVIDUAL_BRACKETS },
      distributionTax: null,
      prepaymentRateBp: 5500,
    };
  }
  return {
    ...base,
    incomeTax: { method: "flat", rateBp: 2200 },
    distributionTax: legalForm === "ike" || legalForm === "ae" ? { rateBp: 500, shareBp: 0 } : null,
    prepaymentRateBp: 8000,
  };
}
