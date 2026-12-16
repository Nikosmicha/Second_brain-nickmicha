import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { profileAt, taxProfileSettingsSchema, type TaxProfile } from "@/lib/finance/tax-profile";
import type { BankMovement, CashAccount, LedgerDoc, OverviewInput, TaxPayment } from "@/lib/finance/engine";
import { dbError } from "@/lib/api/handler";

export interface DocumentRow {
  id: string;
  business_id: string;
  direction: "income" | "expense";
  doc_type: string;
  series: string | null;
  number: string | null;
  issue_date: string;
  counterparty_afm: string | null;
  counterparty_name: string | null;
  description: string | null;
  net_cents: number;
  vat_cents: number;
  total_cents: number;
  vat_breakdown: Array<{ rateBp: number; netCents: number; vatCents: number }>;
  category_id: string | null;
  status: "confirmed" | "needs_review" | "ignored";
  source: string;
  mark: string | null;
  paid: boolean;
  due_date: string | null;
  file_path: string | null;
  created_at: string;
}

export const DOCUMENT_COLUMNS =
  "id,business_id,direction,doc_type,series,number,issue_date,counterparty_afm,counterparty_name,description,net_cents,vat_cents,total_cents,vat_breakdown,category_id,status,source,mark,paid,due_date,file_path,created_at";

export interface CategoryRow {
  id: string;
  direction: "income" | "expense";
  name: string;
  vat_deductible: boolean;
  tax_deductible: boolean;
  sort: number;
}

export async function loadTaxProfiles(supabase: SupabaseClient, businessId: string): Promise<TaxProfile[]> {
  const { data, error } = await supabase
    .from("tax_profiles")
    .select("id,business_id,valid_from,settings")
    .eq("business_id", businessId)
    .order("valid_from");
  dbError(error);
  return (data ?? []).map((r) => ({
    id: r.id,
    businessId: r.business_id,
    validFrom: r.valid_from,
    settings: taxProfileSettingsSchema.parse(r.settings),
  }));
}

export async function loadCategories(supabase: SupabaseClient, businessId: string): Promise<CategoryRow[]> {
  const { data, error } = await supabase
    .from("categories")
    .select("id,direction,name,vat_deductible,tax_deductible,sort")
    .eq("business_id", businessId)
    .order("sort");
  dbError(error);
  return data ?? [];
}

/** Everything the engine needs for one business, read with the user's RLS-scoped client. */
export async function loadLedger(supabase: SupabaseClient, businessId: string, asOf: string) {
  const [profiles, categories, docsRes, accRes, txRes, payRes] = await Promise.all([
    loadTaxProfiles(supabase, businessId),
    loadCategories(supabase, businessId),
    supabase
      .from("documents")
      .select("id,direction,issue_date,net_cents,vat_cents,category_id,status,paid,due_date")
      .eq("business_id", businessId)
      .neq("status", "ignored")
      .lte("issue_date", asOf)
      .limit(20000),
    supabase.from("bank_accounts").select("id,opening_balance_cents,opening_date").eq("business_id", businessId),
    supabase
      .from("bank_transactions")
      .select("account_id,booked_on,amount_cents")
      .eq("business_id", businessId)
      .lte("booked_on", asOf)
      .limit(50000),
    supabase.from("tax_payments").select("kind,period_key,amount_cents,paid_on").eq("business_id", businessId),
  ]);
  dbError(docsRes.error);
  dbError(accRes.error);
  dbError(txRes.error);
  dbError(payRes.error);

  const catById = new Map(categories.map((c) => [c.id, c]));
  const docs: LedgerDoc[] = (docsRes.data ?? []).map((d) => {
    const c = d.category_id ? catById.get(d.category_id) : undefined;
    return {
      id: d.id,
      direction: d.direction,
      issueDate: d.issue_date,
      netCents: Number(d.net_cents),
      vatCents: Number(d.vat_cents),
      vatDeductible: c ? c.vat_deductible : true,
      taxDeductible: c ? c.tax_deductible : true,
      status: d.status === "needs_review" ? "needs_review" : "confirmed",
      paid: d.paid,
      dueDate: d.due_date,
    };
  });
  const accounts: CashAccount[] = (accRes.data ?? []).map((a) => ({
    id: a.id,
    openingBalanceCents: Number(a.opening_balance_cents),
    openingDate: a.opening_date,
  }));
  const movements: BankMovement[] = (txRes.data ?? []).map((t) => ({
    accountId: t.account_id,
    bookedOn: t.booked_on,
    amountCents: Number(t.amount_cents),
  }));
  const payments: TaxPayment[] = (payRes.data ?? []).map((p) => ({
    kind: p.kind,
    periodKey: p.period_key,
    amountCents: Number(p.amount_cents),
    paidOn: p.paid_on,
  }));
  const profile = profileAt(profiles, asOf);
  const input: OverviewInput = { docs, settings: profile.settings, accounts, movements, payments, asOf };
  return { input, profile, profiles, categories };
}
