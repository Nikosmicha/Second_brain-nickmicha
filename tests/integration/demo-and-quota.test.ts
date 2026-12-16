import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDemoBusiness } from "@/lib/demo/seed";
import { loadLedger } from "@/lib/data/ledger";
import { overview } from "@/lib/finance/engine";
import { todayIso } from "@/lib/finance/dates";
import { adminClient, createTestUser, deleteTestUser, type TestUser } from "./supabase-env";

let a: TestUser;
let b: TestUser;
let demoId: string;

beforeAll(async () => {
  a = await createTestUser("demo-a");
  b = await createTestUser("demo-b");
  demoId = await createDemoBusiness(a.client);
});

afterAll(async () => {
  await deleteTestUser(a);
  await deleteTestUser(b);
});

describe("demo business through RLS", () => {
  it("is created entirely with the user's own permissions and computes an overview", async () => {
    const { input } = await loadLedger(a.client, demoId, todayIso());
    expect(input.docs.length).toBeGreaterThan(80);
    expect(input.accounts).toHaveLength(1);
    const o = overview(input);
    expect(o.revenueCents).toBeGreaterThan(0);
    expect(o.needsReviewCount).toBeGreaterThan(0);
  });

  it("is invisible to another user, whose ledger for that id is empty", async () => {
    const docs = await b.client.from("documents").select("id").eq("business_id", demoId);
    expect(docs.data).toEqual([]);
    await expect(loadLedger(b.client, demoId, todayIso())).rejects.toThrow(/φορολογικό προφίλ/);
  });

  it("is deleted with everything in it in one step", async () => {
    const del = await a.client.from("businesses").delete().eq("id", demoId).select("id");
    expect(del.data).toHaveLength(1);
    const admin = adminClient();
    for (const table of ["documents", "bank_transactions", "bank_accounts", "tax_payments", "categories", "tax_profiles"]) {
      const { count } = await admin.from(table).select("*", { count: "exact", head: true }).eq("business_id", demoId);
      expect(count, table).toBe(0);
    }
  });
});

describe("AI quota", () => {
  it("counts atomically and stops at the limit; users cannot call it themselves", async () => {
    const admin = adminClient();
    const results = await Promise.all(Array.from({ length: 5 }, () => admin.rpc("consume_ai_call", { p_user: a.id, p_limit: 3 })));
    const granted = results.filter((r) => r.data !== null).length;
    expect(granted).toBe(3);
    const self = await a.client.rpc("consume_ai_call", { p_user: a.id, p_limit: 1000 });
    expect(self.error).not.toBeNull();
  });
});
