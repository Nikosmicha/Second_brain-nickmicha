import { describe, expect, it } from "vitest";
import { presetFor } from "@/lib/finance/presets";
import { taxProfileSettingsSchema, profileAt, type TaxProfileSettings } from "@/lib/finance/tax-profile";
import { vatPeriodFor, vatPeriodsBetween } from "@/lib/finance/periods";
import {
  cashForecast,
  incomeTaxEstimate,
  overview,
  profitSummary,
  vatPosition,
  vatSummary,
  type LedgerDoc,
} from "@/lib/finance/engine";

let seq = 0;
function doc(p: Partial<LedgerDoc> & Pick<LedgerDoc, "direction" | "issueDate" | "netCents" | "vatCents">): LedgerDoc {
  return {
    id: `d${++seq}`,
    vatDeductible: true,
    taxDeductible: true,
    status: "confirmed",
    paid: true,
    dueDate: null,
    ...p,
  };
}

const individual = presetFor("individual", { vatPeriod: "quarterly", socialSecurityMonthlyCents: 25_000 });
const ike = presetFor("ike", { vatPeriod: "monthly" });
const exempt = presetFor("individual", { vatRegime: "exempt", vatPeriod: "quarterly" });

describe("presets are valid profiles", () => {
  it.each(["individual", "oe", "ee", "ike", "ae"] as const)("%s", (form) => {
    expect(() => taxProfileSettingsSchema.parse(presetFor(form))).not.toThrow();
  });
  it("rejects a profile whose brackets are out of order", () => {
    const bad: TaxProfileSettings = {
      ...individual,
      incomeTax: { method: "progressive", brackets: [{ upToCents: 500, rateBp: 1000 }, { upToCents: 100, rateBp: 2000 }, { upToCents: null, rateBp: 3000 }] },
    };
    expect(taxProfileSettingsSchema.safeParse(bad).success).toBe(false);
  });
});

describe("VAT periods", () => {
  it("quarterly period and due date come from the profile", () => {
    const p = vatPeriodFor("2026-05-14", individual.vat);
    expect(p).toMatchObject({ key: "2026-Q2", from: "2026-04-01", to: "2026-06-30", dueDate: "2026-07-31" });
  });
  it("monthly period, due date honours a fixed day", () => {
    const p = vatPeriodFor("2026-02-10", { ...ike.vat, dueDay: 20 });
    expect(p).toMatchObject({ key: "2026-M02", from: "2026-02-01", to: "2026-02-28", dueDate: "2026-03-20" });
  });
  it("December quarter is due next January", () => {
    expect(vatPeriodFor("2026-12-31", individual.vat).dueDate).toBe("2027-01-31");
  });
  it("lists the periods in a range", () => {
    expect(vatPeriodsBetween({ from: "2026-01-01", to: "2026-07-15" }, individual.vat).map((p) => p.key)).toEqual([
      "2026-Q1",
      "2026-Q2",
      "2026-Q3",
    ]);
  });
});

describe("VAT summary per tax profile", () => {
  const docs = [
    doc({ direction: "income", issueDate: "2026-01-10", netCents: 100_000, vatCents: 24_000 }),
    doc({ direction: "income", issueDate: "2026-02-10", netCents: 50_000, vatCents: 6_500 }), // 13%
    doc({ direction: "expense", issueDate: "2026-02-15", netCents: 20_000, vatCents: 4_800 }),
    doc({ direction: "expense", issueDate: "2026-03-01", netCents: 10_000, vatCents: 2_400, vatDeductible: false }),
    // credit note reduces output VAT
    doc({ direction: "income", issueDate: "2026-03-20", netCents: -10_000, vatCents: -2_400 }),
  ];

  it("normal regime: output − deductible input", () => {
    const s = vatSummary(docs, individual, vatPeriodFor("2026-02-01", individual.vat));
    expect(s.outputVatCents).toBe(24_000 + 6_500 - 2_400);
    expect(s.inputVatCents).toBe(4_800);
    expect(s.nonDeductibleVatCents).toBe(2_400);
    expect(s.balanceCents).toBe(28_100 - 4_800);
  });

  it("monthly regime splits the same documents per month", () => {
    const jan = vatSummary(docs, ike, vatPeriodFor("2026-01-01", ike.vat));
    const feb = vatSummary(docs, ike, vatPeriodFor("2026-02-01", ike.vat));
    expect(jan.balanceCents).toBe(24_000);
    expect(feb.balanceCents).toBe(6_500 - 4_800);
  });

  it("exempt regime owes no VAT and treats input VAT as cost", () => {
    const s = vatSummary(docs, exempt, vatPeriodFor("2026-02-01", exempt.vat));
    expect(s.outputVatCents).toBe(0);
    expect(s.inputVatCents).toBe(0);
    expect(s.balanceCents).toBe(0);
    expect(s.nonDeductibleVatCents).toBe(4_800 + 2_400);
  });

  it("carries a credit forward and counts only periods not yet due", () => {
    const credit = [
      doc({ direction: "expense", issueDate: "2026-01-05", netCents: 100_000, vatCents: 24_000 }),
      doc({ direction: "income", issueDate: "2026-02-05", netCents: 50_000, vatCents: 12_000 }),
      doc({ direction: "income", issueDate: "2026-03-05", netCents: 100_000, vatCents: 24_000 }),
    ];
    const pos = vatPosition(credit, ike, [], "2026-03-10");
    const byKey = Object.fromEntries(pos.periods.map((p) => [p.period.key, p]));
    expect(byKey["2026-M01"].owedCents).toBe(0);
    expect(byKey["2026-M02"].owedCents).toBe(0); // 12.000 − 24.000 credit
    expect(byKey["2026-M03"].carriedInCents).toBe(12_000);
    expect(byKey["2026-M03"].owedCents).toBe(12_000);
    // Feb due 31/03 (not yet due) owes 0, March owes 12.000
    expect(pos.openOwedCents).toBe(12_000);
  });

  it("subtracts a recorded payment for the period", () => {
    const d = [doc({ direction: "income", issueDate: "2026-02-05", netCents: 100_000, vatCents: 24_000 })];
    const pos = vatPosition(d, ike, [{ kind: "vat", periodKey: "2026-M02", amountCents: 24_000, paidOn: "2026-03-05" }], "2026-03-06");
    expect(pos.openOwedCents).toBe(0);
  });

  it("includes last year's final period while it is not yet due", () => {
    const d = [doc({ direction: "income", issueDate: "2026-11-05", netCents: 100_000, vatCents: 24_000 })];
    expect(vatPosition(d, individual, [], "2027-01-15").openOwedCents).toBe(24_000);
    expect(vatPosition(d, individual, [], "2027-02-01").openOwedCents).toBe(0);
  });
});

describe("profit", () => {
  it("counts non-deductible VAT as cost and excludes non-tax-deductible expenses from taxable profit", () => {
    const d = [
      doc({ direction: "income", issueDate: "2026-01-10", netCents: 200_000, vatCents: 48_000 }),
      doc({ direction: "expense", issueDate: "2026-01-11", netCents: 50_000, vatCents: 12_000 }),
      doc({ direction: "expense", issueDate: "2026-01-12", netCents: 10_000, vatCents: 2_400, vatDeductible: false, taxDeductible: false }),
    ];
    const p = profitSummary(d, individual, { from: "2026-01-01", to: "2026-12-31" });
    expect(p.revenueCents).toBe(200_000);
    expect(p.expensesCents).toBe(50_000 + 12_400);
    expect(p.operatingProfitCents).toBe(200_000 - 62_400);
    expect(p.taxableProfitBeforeSocialCents).toBe(150_000);
  });
});

describe("income tax per legal form", () => {
  it("progressive brackets (individual) are applied slice by slice", () => {
    const t = incomeTaxEstimate(2_500_000, individual); // 25.000 €
    // 10.000×9% + 10.000×20% + 5.000×26% = 900 + 2.000 + 1.300 = 4.200 €
    expect(t.incomeTaxCents).toBe(420_000);
    expect(t.distributionTaxCents).toBe(0);
    expect(t.brackets.filter((b) => b.taxedCents > 0)).toHaveLength(3);
  });

  it("uses whatever brackets the profile holds, not built-in ones", () => {
    const custom: TaxProfileSettings = {
      ...individual,
      incomeTax: { method: "progressive", brackets: [{ upToCents: 100_000, rateBp: 0 }, { upToCents: null, rateBp: 5000 }] },
    };
    expect(incomeTaxEstimate(300_000, custom).incomeTaxCents).toBe(100_000);
  });

  it("flat rate plus distribution tax (ΙΚΕ)", () => {
    const withDividends: TaxProfileSettings = { ...ike, distributionTax: { rateBp: 500, shareBp: 10000 } };
    const t = incomeTaxEstimate(1_000_000, withDividends); // 10.000 €
    expect(t.incomeTaxCents).toBe(220_000);
    expect(t.distributionTaxCents).toBe(39_000); // 5% of 7.800
    expect(t.totalCents).toBe(259_000);
  });

  it("a loss means no tax", () => {
    expect(incomeTaxEstimate(-50_000, ike).totalCents).toBe(0);
  });
});

describe("overview: turnover vs net profit vs available cash", () => {
  const docs = [
    doc({ direction: "income", issueDate: "2026-01-15", netCents: 300_000, vatCents: 72_000 }),
    doc({ direction: "income", issueDate: "2026-02-15", netCents: 200_000, vatCents: 48_000 }),
    doc({ direction: "expense", issueDate: "2026-02-20", netCents: 100_000, vatCents: 24_000 }),
  ];
  const accounts = [{ id: "a", openingBalanceCents: 100_000, openingDate: "2025-12-31" }];
  const movements = [
    { accountId: "a", bookedOn: "2026-01-20", amountCents: 372_000 },
    { accountId: "a", bookedOn: "2026-02-25", amountCents: -124_000 },
  ];

  it("individual, quarterly VAT, EFKA deductible", () => {
    const o = overview({ docs, settings: individual, accounts, movements, payments: [], asOf: "2026-03-10" });
    expect(o.revenueCents).toBe(500_000);
    expect(o.operatingProfitCents).toBe(400_000);
    expect(o.socialSecurityAccruedCents).toBe(75_000); // 3 × 250 €
    expect(o.taxableProfitCents).toBe(325_000);
    expect(o.tax.incomeTaxCents).toBe(29_250); // 3.250 × 9%
    expect(o.netProfitCents).toBe(400_000 - 75_000 - 29_250);
    expect(o.bankBalanceCents).toBe(348_000);
    const vat = o.deductions.find((d) => d.key === "vat")!;
    expect(vat.amountCents).toBe(72_000 + 48_000 - 24_000);
    expect(o.availableCashCents).toBe(348_000 - 96_000 - 29_250 - 25_000);
  });

  it("same documents, ΙΚΕ with monthly VAT: January is past due so only February/March count", () => {
    const o = overview({ docs, settings: ike, accounts, movements, payments: [], asOf: "2026-03-10" });
    expect(o.tax.incomeTaxCents).toBe(88_000); // 22% of 4.000 €
    expect(o.deductions.find((d) => d.key === "vat")!.amountCents).toBe(48_000 - 24_000);
    expect(o.socialSecurityAccruedCents).toBe(0);
  });

  it("exempt business sets nothing aside for VAT", () => {
    const o = overview({ docs, settings: exempt, accounts, movements, payments: [], asOf: "2026-03-10" });
    expect(o.deductions.find((d) => d.key === "vat")!.amountCents).toBe(0);
    expect(o.expensesCents).toBe(124_000);
  });

  it("uses the profile version in force on a date", () => {
    const versions = [
      { id: "1", businessId: "b", validFrom: "2025-01-01", settings: individual },
      { id: "2", businessId: "b", validFrom: "2026-06-01", settings: ike },
    ];
    expect(profileAt(versions, "2026-03-01").id).toBe("1");
    expect(profileAt(versions, "2026-06-01").id).toBe("2");
  });
});

describe("cash forecast", () => {
  it("adds receivables, payables, VAT and EFKA in date order", () => {
    const docs = [
      doc({ direction: "income", issueDate: "2026-03-01", netCents: 100_000, vatCents: 24_000, paid: false, dueDate: "2026-03-31" }),
      doc({ direction: "expense", issueDate: "2026-03-02", netCents: 50_000, vatCents: 12_000, paid: false, dueDate: null }),
    ];
    const f = cashForecast(
      { docs, settings: individual, accounts: [{ id: "a", openingBalanceCents: 10_000, openingDate: "2026-01-01" }], movements: [], payments: [], asOf: "2026-03-10" },
      { horizons: [30, 60] },
    );
    const kinds = f.events.map((e) => e.kind);
    expect(kinds).toContain("receivable");
    expect(kinds).toContain("payable");
    expect(kinds).toContain("social_security");
    const h30 = f.horizons[0];
    // +1.240 (31/03) −620 (01/04) −250 (31/03) −250 (30/04 is outside 30 days: 10/03+30 = 09/04)
    expect(h30.balanceCents).toBe(10_000 + 124_000 - 62_000 - 25_000);
    // within 60 days also: Q1 VAT due 30/04 (24.000 − 12.000) and April EFKA
    expect(kinds).toContain("vat");
    expect(f.horizons[1].balanceCents).toBe(10_000 + 124_000 - 62_000 - 25_000 - 12_000 - 25_000);
    expect(f.horizons[1].lowestCents).toBeLessThanOrEqual(f.horizons[1].balanceCents);
  });
});
