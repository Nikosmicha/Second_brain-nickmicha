import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { syncMyData } from "@/lib/mydata/sync";
import { serverEnv } from "@/lib/env";

export const maxDuration = 300;

/**
 * Daily job (Vercel Cron): keeps the free Supabase project active and syncs every business
 * that has myDATA connected. Protected by CRON_SECRET.
 */
export async function GET(req: Request) {
  const secret = serverEnv().CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const admin = createAdminClient();
  const { data, error } = await admin.from("integrations").select("business_id").eq("provider", "mydata");
  if (error) return NextResponse.json({ error: "db" }, { status: 500 });
  const results: Array<{ businessId: string; ok: boolean; imported?: number }> = [];
  for (const row of data ?? []) {
    try {
      const r = await syncMyData(row.business_id);
      results.push({ businessId: row.business_id, ok: true, imported: r.imported });
    } catch {
      results.push({ businessId: row.business_id, ok: false });
    }
  }
  return NextResponse.json({ ok: true, synced: results.length, failed: results.filter((r) => !r.ok).length });
}
