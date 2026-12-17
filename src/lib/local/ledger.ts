import type { BankMovement, CashAccount, LedgerDoc, OverviewInput, TaxPayment } from "@/lib/finance/engine";
import { profileAt } from "@/lib/finance/tax-profile";
import type { BusinessData } from "./store";

/** Turns a business's stored data into the engine's input as of a date. */
export function ledgerOf(data: BusinessData, asOf: string) {
  const catById = new Map(data.categories.map((c) => [c.id, c]));
  const docs: LedgerDoc[] = data.documents
    .filter((d) => d.status !== "ignored" && d.issue_date <= asOf)
    .map((d) => {
      const c = d.category_id ? catById.get(d.category_id) : undefined;
      return {
        id: d.id,
        direction: d.direction,
        issueDate: d.issue_date,
        netCents: d.net_cents,
        vatCents: d.vat_cents,
        vatDeductible: c ? c.vat_deductible : true,
        taxDeductible: c ? c.tax_deductible : true,
        status: d.status === "needs_review" ? "needs_review" : "confirmed",
        paid: d.paid,
        dueDate: d.due_date,
      };
    });
  const accounts: CashAccount[] = data.accounts.map((a) => ({ id: a.id, openingBalanceCents: a.opening_balance_cents, openingDate: a.opening_date }));
  const movements: BankMovement[] = data.transactions
    .filter((t) => t.booked_on <= asOf)
    .map((t) => ({ accountId: t.account_id, bookedOn: t.booked_on, amountCents: t.amount_cents }));
  const payments: TaxPayment[] = data.payments.map((p) => ({ kind: p.kind, periodKey: p.period_key, amountCents: p.amount_cents, paidOn: p.paid_on }));
  const profile = profileAt(data.profiles, asOf);
  const input: OverviewInput = { docs, settings: profile.settings, accounts, movements, payments, asOf };
  return { input, profile };
}
