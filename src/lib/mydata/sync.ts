import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { openSecret, sealSecret, secretContext, type SealedSecret } from "@/lib/crypto/secrets";
import { addDays, iso, parts, todayIso } from "@/lib/finance/dates";
import { findRule, type Rule } from "@/lib/rules";
import { dbError } from "@/lib/api/handler";
import { fetchMyData, MyDataError, type MyDataCredentials } from "./client";

type Env = "production" | "sandbox";

/** Encrypts and stores a business's myDATA credentials. Never returns them. */
export async function saveMyDataCredentials(businessId: string, creds: MyDataCredentials, environment: Env) {
  const sealed = sealSecret(JSON.stringify(creds), secretContext.mydata(businessId));
  const admin = createAdminClient();
  const { error } = await admin
    .from("integrations")
    .upsert(
      { business_id: businessId, provider: "mydata", environment, ...sealed, status: "connected", last_error: null },
      { onConflict: "business_id,provider" },
    );
  dbError(error);
}

export async function deleteMyDataCredentials(businessId: string) {
  const { error } = await createAdminClient().from("integrations").delete().eq("business_id", businessId).eq("provider", "mydata");
  dbError(error);
}

async function loadCredentials(businessId: string): Promise<{ creds: MyDataCredentials; environment: Env; lastSync: string | null } | null> {
  const { data, error } = await createAdminClient()
    .from("integrations")
    .select("ciphertext,iv,auth_tag,key_version,environment,last_sync_at")
    .eq("business_id", businessId)
    .eq("provider", "mydata")
    .maybeSingle();
  dbError(error);
  if (!data) return null;
  const creds = JSON.parse(openSecret(data as SealedSecret, secretContext.mydata(businessId))) as MyDataCredentials;
  return { creds, environment: data.environment as Env, lastSync: data.last_sync_at };
}

export async function testMyDataCredentials(creds: MyDataCredentials, environment: Env) {
  const today = todayIso();
  await fetchMyData(creds, environment, "received", { from: addDays(today, -7), to: today }, 1);
}

export interface SyncResult {
  imported: number;
  cancelled: number;
  from: string;
  to: string;
}

/**
 * Pulls received (expense) and transmitted (income) documents into the business's ledger.
 * Callers must have checked that the requester may edit this business (or be the cron job).
 */
export async function syncMyData(businessId: string): Promise<SyncResult> {
  const admin = createAdminClient();
  const stored = await loadCredentials(businessId);
  if (!stored) throw new MyDataError("Δεν έχει συνδεθεί το myDATA για αυτή την επιχείρηση.");
  const to = todayIso();
  // First sync: from the start of last year. Later syncs: re-read the last 45 days to catch late transmissions.
  const from = stored.lastSync ? addDays(stored.lastSync.slice(0, 10), -45) : iso(parts(to).y - 1, 1, 1);

  try {
    const [received, transmitted] = await Promise.all([
      fetchMyData(stored.creds, stored.environment, "received", { from, to }),
      fetchMyData(stored.creds, stored.environment, "transmitted", { from, to }),
    ]);
    const { data: rules, error: rErr } = await admin.from("categorization_rules").select("id,direction,match_type,pattern,category_id").eq("business_id", businessId);
    dbError(rErr);
    const invoices = [...received.invoices, ...transmitted.invoices];
    const rows = invoices.map((inv) => {
      const rule = findRule((rules ?? []) as Rule[], { direction: inv.direction, afm: inv.counterpartyAfm, text: inv.counterpartyName });
      return {
        business_id: businessId,
        direction: inv.direction,
        doc_type: inv.docType.slice(0, 20) || "invoice",
        series: inv.series?.slice(0, 50) ?? null,
        number: inv.number?.slice(0, 50) ?? null,
        issue_date: inv.issueDate,
        counterparty_afm: inv.counterpartyAfm && /^[A-Z0-9]{1,20}$/.test(inv.counterpartyAfm) ? inv.counterpartyAfm : null,
        counterparty_name: inv.counterpartyName?.slice(0, 200) ?? null,
        net_cents: inv.netCents,
        vat_cents: inv.vatCents,
        vat_breakdown: inv.vatBreakdown,
        category_id: rule?.category_id ?? null,
        status: rule ? "confirmed" : "needs_review",
        source: "mydata",
        mark: inv.mark,
        due_date: null,
      };
    });
    let imported = 0;
    for (let i = 0; i < rows.length; i += 500) {
      const chunk = rows.slice(i, i + 500);
      const { data, error } = await admin
        .from("documents")
        .upsert(chunk, { onConflict: "business_id,mark", ignoreDuplicates: true })
        .select("id");
      dbError(error);
      imported += data?.length ?? 0;
    }
    const cancelledMarks = [...received.cancelledMarks, ...transmitted.cancelledMarks];
    let cancelled = 0;
    if (cancelledMarks.length) {
      const { data, error } = await admin
        .from("documents")
        .update({ status: "ignored" })
        .eq("business_id", businessId)
        .in("mark", cancelledMarks)
        .select("id");
      dbError(error);
      cancelled = data?.length ?? 0;
    }
    await admin
      .from("integrations")
      .update({ last_sync_at: new Date().toISOString(), status: "connected", last_error: null })
      .eq("business_id", businessId)
      .eq("provider", "mydata");
    return { imported, cancelled, from, to };
  } catch (err) {
    const message = err instanceof MyDataError ? err.message : "Αποτυχία συγχρονισμού με την ΑΑΔΕ.";
    await admin.from("integrations").update({ status: "error", last_error: message }).eq("business_id", businessId).eq("provider", "mydata");
    throw err;
  }
}
