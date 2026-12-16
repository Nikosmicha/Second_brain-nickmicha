import { createHash } from "node:crypto";
import { z } from "zod";
import { route, readJson, dbError } from "@/lib/api/handler";
import { requireMembership } from "@/lib/auth/dal";
import { findRule, matchDocument, type Rule } from "@/lib/rules";
import { badRequest } from "@/lib/api/errors";

type P = { businessId: string };

export const GET = route<P>(async (_req, { params }) => {
  const { supabase } = await requireMembership(params.businessId, "viewer");
  const [acc, tx] = await Promise.all([
    supabase.from("bank_accounts").select("id,name,iban_last4,opening_balance_cents,opening_date").eq("business_id", params.businessId).order("created_at"),
    supabase
      .from("bank_transactions")
      .select("id,account_id,booked_on,amount_cents,description,counterparty,category_id,status,matched_document_id,tax_kind")
      .eq("business_id", params.businessId)
      .neq("status", "ignored")
      .order("booked_on", { ascending: false })
      .limit(200),
  ]);
  dbError(acc.error);
  dbError(tx.error);
  return { accounts: acc.data ?? [], transactions: tx.data ?? [] };
});

const importSchema = z.object({
  account: z.union([
    z.object({ id: z.string().uuid() }),
    z.object({
      name: z.string().trim().min(1).max(80),
      ibanLast4: z.string().trim().regex(/^[0-9A-Z]{4}$/i).optional().or(z.literal("")),
      openingBalanceCents: z.number().int(),
      openingDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    }),
  ]),
  rows: z
    .array(
      z.object({
        bookedOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        description: z.string().max(500),
        amountCents: z.number().int().refine((v) => v !== 0),
      }),
    )
    .min(1)
    .max(5000),
});

/**
 * Imports parsed statement rows. Re-importing the same file is safe: each row gets a hash of
 * (date, amount, description, occurrence) and duplicates are skipped by a unique index.
 */
export const POST = route<P>(async (req, { params }) => {
  const { supabase } = await requireMembership(params.businessId, "editor");
  const body = await readJson(req, importSchema);
  const bid = params.businessId;

  let accountId: string;
  if ("id" in body.account) {
    const { data } = await supabase.from("bank_accounts").select("id").eq("business_id", bid).eq("id", body.account.id).maybeSingle();
    if (!data) throw badRequest("Ο λογαριασμός δεν βρέθηκε.");
    accountId = data.id;
  } else {
    const { data, error } = await supabase
      .from("bank_accounts")
      .insert({
        business_id: bid,
        name: body.account.name,
        iban_last4: body.account.ibanLast4 ? body.account.ibanLast4.toUpperCase() : null,
        opening_balance_cents: body.account.openingBalanceCents,
        opening_date: body.account.openingDate,
      })
      .select("id")
      .single();
    dbError(error);
    accountId = data!.id;
  }

  const [{ data: rules }, { data: unpaid }] = await Promise.all([
    supabase.from("categorization_rules").select("id,direction,match_type,pattern,category_id").eq("business_id", bid),
    supabase.from("documents").select("id,direction,issue_date,total_cents,paid").eq("business_id", bid).eq("paid", false).neq("status", "ignored").limit(5000),
  ]);

  const seen = new Map<string, number>();
  const taken = new Set<string>();
  const rows = body.rows.map((r) => {
    const base = `${r.bookedOn}|${r.amountCents}|${r.description.trim().toUpperCase()}`;
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    const hash = createHash("sha256").update(`${base}|${n}`).digest("hex").slice(0, 40);
    const direction = r.amountCents > 0 ? "income" : "expense";
    const rule = findRule((rules ?? []) as Rule[], { direction, text: r.description });
    const match = matchDocument(r, unpaid ?? [], taken);
    if (match) taken.add(match);
    return {
      business_id: bid,
      account_id: accountId,
      booked_on: r.bookedOn,
      amount_cents: r.amountCents,
      description: r.description.trim(),
      category_id: rule?.category_id ?? null,
      matched_document_id: match,
      status: rule || match ? "confirmed" : "needs_review",
      import_hash: hash,
      source: "csv",
    };
  });

  let inserted = 0;
  for (let i = 0; i < rows.length; i += 500) {
    const { data, error } = await supabase
      .from("bank_transactions")
      .upsert(rows.slice(i, i + 500), { onConflict: "account_id,import_hash", ignoreDuplicates: true })
      .select("id,matched_document_id");
    dbError(error);
    inserted += data?.length ?? 0;
    const matched = (data ?? []).map((d) => d.matched_document_id).filter((x): x is string => !!x);
    if (matched.length) await supabase.from("documents").update({ paid: true }).eq("business_id", bid).in("id", matched);
  }
  return {
    accountId,
    received: rows.length,
    inserted,
    duplicates: rows.length - inserted,
    matched: rows.filter((r) => r.matched_document_id).length,
    needsReview: rows.filter((r) => r.status === "needs_review").length,
  };
});
