import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { todayIso } from "@/lib/finance/dates";
import { dbError } from "@/lib/api/handler";
import { loadCategories } from "@/lib/data/ledger";
import { DEMO_SETTINGS, generateDemo } from "./generate";

/** Creates the demo business for the signed-in user and fills it. All writes go through RLS. */
export async function createDemoBusiness(supabase: SupabaseClient): Promise<string> {
  const demo = generateDemo(todayIso());
  const { data: businessId, error } = await supabase.rpc("create_business", {
    p_name: demo.business.name,
    p_afm: demo.business.afm,
    p_legal_form: "individual",
    p_tax_settings: DEMO_SETTINGS,
    p_is_demo: true,
  });
  dbError(error);
  const id = businessId as string;
  try {
    const categories = await loadCategories(supabase, id);
    const cat = (direction: "income" | "expense", name: string | null) =>
      name ? (categories.find((c) => c.direction === direction && c.name === name)?.id ?? null) : null;

    const docRows = demo.documents.map((d) => ({
      business_id: id,
      direction: d.direction,
      doc_type: "invoice",
      series: d.series || null,
      number: d.number,
      issue_date: d.issue_date,
      counterparty_afm: d.counterparty_afm,
      counterparty_name: d.counterparty_name,
      description: d.description,
      net_cents: d.net_cents,
      vat_cents: d.vat_cents,
      vat_breakdown: d.vat_breakdown,
      category_id: cat(d.direction, d.category),
      status: d.status,
      source: "demo",
      mark: d.mark,
      paid: d.paid,
      due_date: d.due_date,
    }));
    const { data: docs, error: e1 } = await supabase.from("documents").insert(docRows).select("id,mark");
    dbError(e1);
    const docIdByMark = new Map((docs ?? []).map((d) => [d.mark as string, d.id as string]));

    const { data: account, error: e2 } = await supabase
      .from("bank_accounts")
      .insert({ business_id: id, name: "Τρεχούμενος (demo)", iban_last4: "0421", opening_balance_cents: demo.openingBalanceCents, opening_date: demo.openingDate })
      .select("id")
      .single();
    dbError(e2);

    const txRows = demo.transactions.map((t, i) => {
      const doc = t.documentIndex !== null ? demo.documents[t.documentIndex] : null;
      return {
        business_id: id,
        account_id: account!.id,
        booked_on: t.booked_on,
        amount_cents: t.amount_cents,
        description: t.description,
        counterparty: t.counterparty,
        category_id: doc ? cat(doc.direction, t.category) : null,
        status: t.status,
        tax_kind: t.tax_kind,
        matched_document_id: doc ? (docIdByMark.get(doc.mark) ?? null) : null,
        import_hash: `demo-${i}`,
        source: "demo",
      };
    });
    const { data: txs, error: e3 } = await supabase.from("bank_transactions").insert(txRows).select("id,import_hash");
    dbError(e3);
    const txIdByHash = new Map((txs ?? []).map((t) => [t.import_hash as string, t.id as string]));

    const { error: e4 } = await supabase.from("tax_payments").insert(
      demo.taxPayments.map((p) => ({
        business_id: id,
        kind: p.kind,
        period_key: p.period_key,
        amount_cents: p.amount_cents,
        paid_on: p.paid_on,
        bank_transaction_id: txIdByHash.get(`demo-${p.transactionIndex}`) ?? null,
      })),
    );
    dbError(e4);

    const { error: e5 } = await supabase.from("categorization_rules").insert(
      demo.rules.map((r) => ({ business_id: id, direction: r.direction, match_type: r.match_type, pattern: r.pattern, category_id: cat(r.direction, r.category) })),
    );
    dbError(e5);
  } catch (err) {
    await supabase.from("businesses").delete().eq("id", id);
    throw err;
  }
  return id;
}
