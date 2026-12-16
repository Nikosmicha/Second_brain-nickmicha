import { z } from "zod";
import { route, readJson, dbError } from "@/lib/api/handler";
import { requireMembership } from "@/lib/auth/dal";
import { DOCUMENT_COLUMNS, loadCategories, type DocumentRow } from "@/lib/data/ledger";
import { matchDocument } from "@/lib/rules";
import { vatPeriodFor } from "@/lib/finance/periods";
import { loadTaxProfiles } from "@/lib/data/ledger";
import { profileAt } from "@/lib/finance/tax-profile";
import { addMonths, parts } from "@/lib/finance/dates";
import { badRequest, notFound } from "@/lib/api/errors";

type P = { businessId: string };

function guessTaxKind(text: string): "vat" | "social_security" | "income_tax" | null {
  const t = text.normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase();
  if (/ΕΦΚΑ|EFKA|ΟΑΕΕ|ΤΣΜΕΔΕ/.test(t)) return "social_security";
  if (/ΦΠΑ|Φ\.Π\.Α|VAT/.test(t)) return "vat";
  if (/ΦΟΡΟΣ ΕΙΣΟΔΗΜΑΤΟΣ|ΕΚΚΑΘΑΡΙΣΤΙΚΟ/.test(t)) return "income_tax";
  return null;
}

export const GET = route<P>(async (_req, { params }) => {
  const { supabase } = await requireMembership(params.businessId, "viewer");
  const id = params.businessId;
  const [docsRes, txRes, confirmedRes, unpaidRes, profiles] = await Promise.all([
    supabase.from("documents").select(DOCUMENT_COLUMNS).eq("business_id", id).eq("status", "needs_review").order("issue_date", { ascending: false }).limit(100),
    supabase.from("bank_transactions").select("id,booked_on,amount_cents,description,counterparty,account_id").eq("business_id", id).eq("status", "needs_review").order("booked_on", { ascending: false }).limit(100),
    supabase.from("documents").select("counterparty_afm,category_id").eq("business_id", id).eq("status", "confirmed").not("counterparty_afm", "is", null).not("category_id", "is", null).limit(5000),
    supabase.from("documents").select("id,direction,issue_date,total_cents,paid,counterparty_name").eq("business_id", id).eq("paid", false).neq("status", "ignored").limit(2000),
    loadTaxProfiles(supabase, id),
  ]);
  dbError(docsRes.error);
  dbError(txRes.error);

  // Suggest the category most often used for the same counterparty.
  const votes = new Map<string, Map<string, number>>();
  for (const r of confirmedRes.data ?? []) {
    const m = votes.get(r.counterparty_afm!) ?? new Map();
    m.set(r.category_id!, (m.get(r.category_id!) ?? 0) + 1);
    votes.set(r.counterparty_afm!, m);
  }
  const suggestFor = (afm: string | null) => {
    if (!afm || !votes.has(afm)) return null;
    return [...votes.get(afm)!.entries()].sort((a, b) => b[1] - a[1])[0][0];
  };

  const unpaid = unpaidRes.data ?? [];
  const taken = new Set<string>();
  const docs = (docsRes.data ?? []) as DocumentRow[];
  const transactions = (txRes.data ?? []).map((t) => {
    const matchId = matchDocument({ bookedOn: t.booked_on, amountCents: Number(t.amount_cents) }, unpaid, taken);
    if (matchId) taken.add(matchId);
    const match = matchId ? unpaid.find((d) => d.id === matchId) : null;
    const taxKind = guessTaxKind(`${t.description} ${t.counterparty ?? ""}`);
    let periodKey: string | null = null;
    if (taxKind && profiles.length) {
      const settings = profileAt(profiles, t.booked_on).settings;
      const { y, m } = parts(t.booked_on);
      const prev = addMonths(y, m, -1);
      const prevDate = `${prev.y}-${String(prev.m).padStart(2, "0")}-15`;
      periodKey =
        taxKind === "vat"
          ? vatPeriodFor(prevDate, settings.vat).key
          : taxKind === "social_security"
            ? `${prev.y}-M${String(prev.m).padStart(2, "0")}`
            : `FY${y - 1}`;
    }
    return {
      ...t,
      suggestion: {
        documentId: matchId,
        documentLabel: match ? `${match.counterparty_name ?? "Παραστατικό"} · ${match.issue_date}` : null,
        taxKind,
        periodKey,
      },
    };
  });

  return {
    documents: docs.map((d) => ({ ...d, suggestedCategoryId: suggestFor(d.counterparty_afm) })),
    transactions,
    categories: await loadCategories(supabase, id),
  };
});

const resolveSchema = z.discriminatedUnion("action", [
  z.object({
    kind: z.literal("document"),
    action: z.literal("categorize"),
    id: z.string().uuid(),
    categoryId: z.string().uuid(),
    remember: z.boolean().default(false),
  }),
  z.object({ kind: z.literal("document"), action: z.literal("ignore"), id: z.string().uuid() }),
  z.object({
    kind: z.literal("transaction"),
    action: z.literal("categorize_tx"),
    id: z.string().uuid(),
    categoryId: z.string().uuid(),
    rememberText: z.string().trim().min(2).max(100).optional(),
  }),
  z.object({ kind: z.literal("transaction"), action: z.literal("match"), id: z.string().uuid(), documentId: z.string().uuid() }),
  z.object({
    kind: z.literal("transaction"),
    action: z.literal("tax"),
    id: z.string().uuid(),
    taxKind: z.enum(["vat", "income_tax", "social_security"]),
    periodKey: z.string().regex(/^(\d{4}-(M\d{2}|Q[1-4])|FY\d{4})$/),
  }),
  z.object({ kind: z.literal("transaction"), action: z.literal("ignore_tx"), id: z.string().uuid() }),
]);

export const POST = route<P>(async (req, { params }) => {
  const { supabase } = await requireMembership(params.businessId, "editor");
  const body = await readJson(req, resolveSchema);
  const bid = params.businessId;

  if (body.kind === "document") {
    const { data: doc, error } = await supabase.from("documents").select("id,direction,counterparty_afm").eq("business_id", bid).eq("id", body.id).maybeSingle();
    dbError(error);
    if (!doc) throw notFound();
    if (body.action === "ignore") {
      dbError((await supabase.from("documents").update({ status: "ignored" }).eq("business_id", bid).eq("id", body.id)).error);
      return { ok: true };
    }
    dbError((await supabase.from("documents").update({ category_id: body.categoryId, status: "confirmed" }).eq("business_id", bid).eq("id", body.id)).error);
    let applied = 0;
    if (body.remember && doc.counterparty_afm) {
      dbError(
        (
          await supabase
            .from("categorization_rules")
            .upsert(
              { business_id: bid, direction: doc.direction, match_type: "afm", pattern: doc.counterparty_afm, category_id: body.categoryId },
              { onConflict: "business_id,direction,match_type,pattern" },
            )
        ).error,
      );
      // Apply the new rule to the rest of the queue right away.
      const { data } = await supabase
        .from("documents")
        .update({ category_id: body.categoryId, status: "confirmed" })
        .eq("business_id", bid)
        .eq("status", "needs_review")
        .eq("direction", doc.direction)
        .eq("counterparty_afm", doc.counterparty_afm)
        .select("id");
      applied = data?.length ?? 0;
    }
    return { ok: true, applied };
  }

  const { data: tx, error } = await supabase.from("bank_transactions").select("id,amount_cents,booked_on").eq("business_id", bid).eq("id", body.id).maybeSingle();
  dbError(error);
  if (!tx) throw notFound();

  switch (body.action) {
    case "categorize_tx": {
      dbError((await supabase.from("bank_transactions").update({ category_id: body.categoryId, status: "confirmed" }).eq("business_id", bid).eq("id", body.id)).error);
      if (body.rememberText) {
        const direction = Number(tx.amount_cents) > 0 ? "income" : "expense";
        dbError(
          (
            await supabase
              .from("categorization_rules")
              .upsert(
                { business_id: bid, direction, match_type: "text", pattern: body.rememberText, category_id: body.categoryId },
                { onConflict: "business_id,direction,match_type,pattern" },
              )
          ).error,
        );
      }
      return { ok: true };
    }
    case "match": {
      const { data: doc } = await supabase.from("documents").select("id,total_cents,direction").eq("business_id", bid).eq("id", body.documentId).maybeSingle();
      if (!doc) throw notFound("Το παραστατικό δεν βρέθηκε");
      const sameSign = (Number(tx.amount_cents) > 0) === (doc.direction === "income");
      if (!sameSign) throw badRequest("Η κίνηση και το παραστατικό έχουν αντίθετη κατεύθυνση.");
      dbError((await supabase.from("bank_transactions").update({ matched_document_id: doc.id, status: "confirmed" }).eq("business_id", bid).eq("id", body.id)).error);
      dbError((await supabase.from("documents").update({ paid: true }).eq("business_id", bid).eq("id", doc.id)).error);
      return { ok: true };
    }
    case "tax": {
      if (Number(tx.amount_cents) >= 0) throw badRequest("Πληρωμή φόρου πρέπει να είναι χρέωση.");
      dbError(
        (
          await supabase.from("tax_payments").insert({
            business_id: bid,
            kind: body.taxKind,
            period_key: body.periodKey,
            amount_cents: Math.abs(Number(tx.amount_cents)),
            paid_on: tx.booked_on,
            bank_transaction_id: tx.id,
          })
        ).error,
      );
      dbError((await supabase.from("bank_transactions").update({ tax_kind: body.taxKind, status: "confirmed" }).eq("business_id", bid).eq("id", body.id)).error);
      return { ok: true };
    }
    case "ignore_tx": {
      dbError((await supabase.from("bank_transactions").update({ status: "ignored" }).eq("business_id", bid).eq("id", body.id)).error);
      return { ok: true };
    }
  }
});
