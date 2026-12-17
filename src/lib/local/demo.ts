import { todayIso } from "@/lib/finance/dates";
import { DEMO_SETTINGS, generateDemo } from "@/lib/demo/generate";
import { createBusiness, mutateBusiness, newId, nowIso, type DocumentRecord, type TransactionRecord } from "./store";

/** Creates the one-click demo business on this device. */
export async function createDemoBusiness(): Promise<string> {
  const demo = generateDemo(todayIso());
  const created = await createBusiness({ name: demo.business.name, afm: demo.business.afm, legalForm: "individual", settings: DEMO_SETTINGS, isDemo: true });
  const id = created.business.id;
  await mutateBusiness(id, (data) => {
    const cat = (direction: "income" | "expense", name: string | null) =>
      name ? (data.categories.find((c) => c.direction === direction && c.name === name)?.id ?? null) : null;
    const now = nowIso();
    const docs: DocumentRecord[] = demo.documents.map((d) => ({
      id: newId(),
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
      total_cents: d.net_cents + d.vat_cents,
      vat_breakdown: d.vat_breakdown,
      category_id: cat(d.direction, d.category),
      status: d.status,
      source: "demo",
      mark: d.mark,
      paid: d.paid,
      due_date: d.due_date,
      file_path: null,
      created_at: now,
      updated_at: now,
    }));
    const account = { id: newId(), name: "Τρεχούμενος (demo)", iban_last4: "0421", opening_balance_cents: demo.openingBalanceCents, opening_date: demo.openingDate, created_at: now };
    const txs: TransactionRecord[] = demo.transactions.map((t, i) => {
      const docIndex = t.documentIndex;
      const doc = docIndex !== null ? demo.documents[docIndex] : null;
      return {
        id: newId(),
        account_id: account.id,
        booked_on: t.booked_on,
        amount_cents: t.amount_cents,
        description: t.description,
        counterparty: t.counterparty,
        category_id: doc ? cat(doc.direction, t.category) : null,
        status: t.status,
        matched_document_id: doc ? (docs.find((x) => x.mark === doc.mark)?.id ?? null) : null,
        tax_kind: t.tax_kind,
        import_hash: `demo-${i}`,
        source: "demo",
        created_at: now,
      };
    });
    data.documents = docs;
    data.accounts = [account];
    data.transactions = txs;
    data.payments = demo.taxPayments.map((p) => ({
      id: newId(),
      kind: p.kind,
      period_key: p.period_key,
      amount_cents: p.amount_cents,
      paid_on: p.paid_on,
      bank_transaction_id: txs[p.transactionIndex]?.id ?? null,
    }));
    data.rules = demo.rules.map((r) => ({ id: newId(), direction: r.direction, match_type: r.match_type, pattern: r.pattern, category_id: cat(r.direction, r.category)! }));
  });
  return id;
}
