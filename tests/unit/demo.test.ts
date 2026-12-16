import { describe, expect, it } from "vitest";
import { generateDemo, DEMO_SETTINGS } from "@/lib/demo/generate";
import { overview } from "@/lib/finance/engine";
import { taxProfileSettingsSchema } from "@/lib/finance/tax-profile";

describe("demo business", () => {
  const demo = generateDemo("2026-12-16");

  it("is deterministic", () => {
    expect(generateDemo("2026-12-16")).toEqual(demo);
  });

  it("has a valid tax profile and a year of realistic data", () => {
    expect(() => taxProfileSettingsSchema.parse(DEMO_SETTINGS)).not.toThrow();
    expect(demo.documents.length).toBeGreaterThan(80);
    expect(demo.documents.every((d) => d.issue_date <= "2026-12-16" && d.issue_date >= demo.openingDate)).toBe(true);
    expect(new Set(demo.documents.map((d) => d.mark)).size).toBe(demo.documents.length);
    expect(demo.documents.some((d) => d.status === "needs_review")).toBe(true);
    expect(demo.transactions.some((t) => t.status === "needs_review")).toBe(true);
  });

  it("produces a positive, explainable overview", () => {
    const docs = demo.documents.map((d, i) => ({
      id: String(i),
      direction: d.direction,
      issueDate: d.issue_date,
      netCents: d.net_cents,
      vatCents: d.vat_cents,
      vatDeductible: d.category !== "Εστίαση & φιλοξενία",
      taxDeductible: true,
      status: d.status,
      paid: d.paid,
      dueDate: d.due_date,
    }));
    const o = overview({
      docs,
      settings: DEMO_SETTINGS,
      accounts: [{ id: "a", openingBalanceCents: demo.openingBalanceCents, openingDate: demo.openingDate }],
      movements: demo.transactions.map((t) => ({ accountId: "a", bookedOn: t.booked_on, amountCents: t.amount_cents })),
      payments: demo.taxPayments.map((p) => ({ kind: p.kind, periodKey: p.period_key, amountCents: p.amount_cents, paidOn: p.paid_on })),
      asOf: "2026-12-16",
    });
    expect(o.revenueCents).toBeGreaterThan(o.expensesCents);
    expect(o.netProfitCents).toBeLessThan(o.operatingProfitCents);
    expect(o.bankBalanceCents).toBeGreaterThan(0);
    expect(o.availableCashCents).toBeLessThan(o.bankBalanceCents);
  });
});
