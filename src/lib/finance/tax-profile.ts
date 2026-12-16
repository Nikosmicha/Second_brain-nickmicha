import { z } from "zod";

/**
 * A business's tax profile. Every rate, bracket and period the engine uses comes from here;
 * nothing in the calculation code assumes a Greek rate. Rates are integer basis points.
 */

export const LEGAL_FORMS = ["individual", "oe", "ee", "ike", "ae"] as const;
export type LegalForm = (typeof LEGAL_FORMS)[number];

export const LEGAL_FORM_LABELS: Record<LegalForm, string> = {
  individual: "Ατομική επιχείρηση / Ελεύθερος επαγγελματίας",
  oe: "Ο.Ε.",
  ee: "Ε.Ε.",
  ike: "Ι.Κ.Ε.",
  ae: "Α.Ε.",
};

const bp = z.number().int().min(0).max(10000);
const cents = z.number().int();

export const taxBracketSchema = z.object({
  /** Upper bound of the bracket in cents; null for the last, open-ended bracket. */
  upToCents: cents.positive().nullable(),
  rateBp: bp,
});

export const taxProfileSettingsSchema = z
  .object({
    legalForm: z.enum(LEGAL_FORMS),
    vat: z.object({
      regime: z.enum(["normal", "exempt"]),
      period: z.enum(["monthly", "quarterly"]),
      /** Rates offered when entering a document by hand. */
      rateOptionsBp: z.array(bp).min(1),
      defaultRateBp: bp,
      /** The return is due on this day of the month that follows the period by `dueMonthsAfter` months; 'last' = last day. */
      dueMonthsAfter: z.number().int().min(0).max(12),
      dueDay: z.union([z.number().int().min(1).max(28), z.literal("last")]),
    }),
    incomeTax: z.discriminatedUnion("method", [
      z.object({ method: z.literal("progressive"), brackets: z.array(taxBracketSchema).min(1) }),
      z.object({ method: z.literal("flat"), rateBp: bp }),
    ]),
    /** Tax on distributed profit (companies). shareBp = share of after-tax profit expected to be distributed. */
    distributionTax: z.object({ rateBp: bp, shareBp: bp }).nullable(),
    /** Advance payment of next year's tax as a share of this year's tax (informational). */
    prepaymentRateBp: bp.nullable(),
    /** Fixed monthly social security (ΕΦΚΑ) contributions, as declared by the user. */
    socialSecurityMonthlyCents: cents.min(0),
    /** Whether the contributions reduce taxable profit (true for Greek freelancers). */
    socialSecurityDeductible: z.boolean(),
    /** First month (1-12) of the fiscal year. */
    fiscalYearStartMonth: z.number().int().min(1).max(12),
    /** Where the defaults came from, shown to the user next to the disclaimer. */
    sourceNote: z.string().max(500),
  })
  .superRefine((value, ctx) => {
    if (value.incomeTax.method === "progressive") {
      const b = value.incomeTax.brackets;
      for (let i = 0; i < b.length; i++) {
        const isLast = i === b.length - 1;
        if (isLast && b[i].upToCents !== null) {
          ctx.addIssue({ code: "custom", message: "Η τελευταία κλίμακα πρέπει να είναι ανοιχτή." });
        }
        if (!isLast && b[i].upToCents === null) {
          ctx.addIssue({ code: "custom", message: "Μόνο η τελευταία κλίμακα μπορεί να είναι ανοιχτή." });
        }
        if (i > 0 && b[i].upToCents !== null && (b[i - 1].upToCents ?? 0) >= (b[i].upToCents ?? 0)) {
          ctx.addIssue({ code: "custom", message: "Οι κλίμακες πρέπει να είναι σε αύξουσα σειρά." });
        }
      }
    }
    if (!value.vat.rateOptionsBp.includes(value.vat.defaultRateBp)) {
      ctx.addIssue({ code: "custom", message: "Ο προεπιλεγμένος συντελεστής ΦΠΑ πρέπει να είναι στις επιλογές." });
    }
  });

export type TaxProfileSettings = z.infer<typeof taxProfileSettingsSchema>;

export interface TaxProfile {
  id: string;
  businessId: string;
  /** ISO date from which this version applies. */
  validFrom: string;
  settings: TaxProfileSettings;
}

/** Pick the profile version in force on a given ISO date. */
export function profileAt(profiles: readonly TaxProfile[], isoDate: string): TaxProfile {
  const sorted = [...profiles].sort((a, b) => a.validFrom.localeCompare(b.validFrom));
  let current: TaxProfile | undefined;
  for (const p of sorted) {
    if (p.validFrom <= isoDate) current = p;
  }
  const chosen = current ?? sorted[0];
  if (!chosen) throw new Error("Η επιχείρηση δεν έχει φορολογικό προφίλ.");
  return chosen;
}
