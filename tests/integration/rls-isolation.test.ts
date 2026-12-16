import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { presetFor } from "@/lib/finance/presets";
import { adminClient, anonClient, createTestUser, deleteTestUser, type TestUser } from "./supabase-env";

/**
 * Cross-tenant isolation at the database layer: user B, signed in with a real JWT,
 * must not be able to read or change anything belonging to user A's business.
 */
let a: TestUser;
let b: TestUser;
let bizA: string;
let bizB: string;
let docA: string;
let catA: string;
let accA: string;

beforeAll(async () => {
  a = await createTestUser("alice");
  b = await createTestUser("bob");
  const r1 = await a.client.rpc("create_business", {
    p_name: "Α Ε.Π.Ε.",
    p_afm: "123456789",
    p_legal_form: "ike",
    p_tax_settings: presetFor("ike"),
  });
  expect(r1.error).toBeNull();
  bizA = r1.data as string;
  const r2 = await b.client.rpc("create_business", {
    p_name: "Β Ατομική",
    p_afm: "987654321",
    p_legal_form: "individual",
    p_tax_settings: presetFor("individual"),
  });
  expect(r2.error).toBeNull();
  bizB = r2.data as string;

  const cat = await a.client.from("categories").select("id").eq("business_id", bizA).eq("direction", "income").limit(1).single();
  catA = cat.data!.id;
  const d = await a.client
    .from("documents")
    .insert({ business_id: bizA, direction: "income", issue_date: "2026-03-01", net_cents: 100000, vat_cents: 24000, category_id: catA, counterparty_name: "Μυστικός Πελάτης" })
    .select("id")
    .single();
  expect(d.error).toBeNull();
  docA = d.data!.id;
  const acc = await a.client.from("bank_accounts").insert({ business_id: bizA, name: "Λογαριασμός", opening_date: "2026-01-01" }).select("id").single();
  accA = acc.data!.id;

  // A myDATA credential stored by the server
  const admin = adminClient();
  const ins = await admin.from("integrations").insert({ business_id: bizA, provider: "mydata", ciphertext: "x", iv: "y", auth_tag: "z", key_version: 1 });
  expect(ins.error).toBeNull();
});

afterAll(async () => {
  await deleteTestUser(a);
  await deleteTestUser(b);
});

describe("owner sees own data", () => {
  it("A reads A's business, documents and default categories", async () => {
    const biz = await a.client.from("businesses").select("id,name");
    expect(biz.data?.map((x) => x.id)).toEqual([bizA]);
    const docs = await a.client.from("documents").select("id,total_cents").eq("business_id", bizA);
    expect(docs.data).toEqual([{ id: docA, total_cents: 124000 }]);
    const cats = await a.client.from("categories").select("id").eq("business_id", bizA);
    expect(cats.data!.length).toBeGreaterThan(10);
  });
});

describe("user B cannot reach user A's business", () => {
  it("cannot list or read A's business even with its id", async () => {
    const all = await b.client.from("businesses").select("id");
    expect(all.data?.map((x) => x.id)).toEqual([bizB]);
    const one = await b.client.from("businesses").select("*").eq("id", bizA);
    expect(one.data).toEqual([]);
  });

  it.each(["documents", "categories", "bank_accounts", "bank_transactions", "tax_profiles", "business_members", "categorization_rules", "tax_payments", "ai_messages"])(
    "reads nothing from %s of A",
    async (table) => {
      const r = await b.client.from(table).select("*").eq("business_id", bizA);
      expect(r.error).toBeNull();
      expect(r.data).toEqual([]);
    },
  );

  it("cannot update or delete A's document", async () => {
    const up = await b.client.from("documents").update({ net_cents: 1 }).eq("id", docA).select();
    expect(up.data ?? []).toEqual([]);
    const del = await b.client.from("documents").delete().eq("id", docA).select();
    expect(del.data ?? []).toEqual([]);
    const still = await a.client.from("documents").select("net_cents").eq("id", docA).single();
    expect(still.data!.net_cents).toBe(100000);
  });

  it("cannot insert rows into A's business", async () => {
    const r = await b.client.from("documents").insert({ business_id: bizA, direction: "expense", issue_date: "2026-03-02", net_cents: 5, vat_cents: 0 });
    expect(r.error?.code).toBe("42501");
    const t = await b.client.from("bank_transactions").insert({ business_id: bizA, account_id: accA, booked_on: "2026-03-02", amount_cents: 5, import_hash: "h" });
    expect(t.error).not.toBeNull();
  });

  it("cannot move its own document into A's business", async () => {
    const own = await b.client.from("documents").insert({ business_id: bizB, direction: "expense", issue_date: "2026-03-02", net_cents: 5, vat_cents: 0 }).select("id").single();
    const mv = await b.client.from("documents").update({ business_id: bizA }).eq("id", own.data!.id).select();
    expect(mv.error).not.toBeNull();
  });

  it("cannot point its own row at A's category", async () => {
    const r = await b.client.from("documents").insert({ business_id: bizB, direction: "income", issue_date: "2026-03-02", net_cents: 5, vat_cents: 0, category_id: catA });
    expect(r.error).not.toBeNull(); // composite foreign key (business_id, category_id)
  });

  it("cannot add itself as a member of A's business", async () => {
    const r = await b.client.from("business_members").insert({ business_id: bizA, user_id: b.id, role: "owner" });
    expect(r.error).not.toBeNull();
  });

  it("cannot see A's integration status or any stored secret", async () => {
    const st = await b.client.rpc("integration_status", { p_business: bizA });
    expect(st.data).toEqual([]);
    const own = await a.client.rpc("integration_status", { p_business: bizA });
    expect(own.data).toHaveLength(1);
    expect(Object.keys(own.data![0])).not.toContain("ciphertext");
    for (const client of [a.client, b.client]) {
      const raw = await client.from("integrations").select("*");
      expect(raw.error).not.toBeNull(); // no grant at all, not even for the owner
    }
  });

  it("cannot delete A's business", async () => {
    await b.client.from("businesses").delete().eq("id", bizA);
    const still = await a.client.from("businesses").select("id").eq("id", bizA);
    expect(still.data).toHaveLength(1);
  });
});

describe("anonymous and gated users", () => {
  it("anon key alone reads nothing", async () => {
    const r = await anonClient().from("documents").select("*");
    expect(r.data ?? []).toEqual([]);
  });

  it("a signed-in user without an invite cannot create a business, and can after redeeming one", async () => {
    const c = await createTestUser("carol", { grantAccess: false });
    try {
      const denied = await c.client.rpc("create_business", { p_name: "X", p_afm: null, p_legal_form: "individual", p_tax_settings: presetFor("individual") });
      expect(denied.error?.message).toMatch(/invite/);
      const bad = await c.client.rpc("redeem_invite", { p_code: "WRONG-CODE" });
      expect(bad.data).toBe(false);
      const code = `TEST-${Date.now()}`;
      await adminClient().from("invite_codes").insert({ code, max_uses: 1 });
      const ok = await c.client.rpc("redeem_invite", { p_code: code.toLowerCase() });
      expect(ok.data).toBe(true);
      const created = await c.client.rpc("create_business", { p_name: "X", p_afm: null, p_legal_form: "individual", p_tax_settings: presetFor("individual") });
      expect(created.error).toBeNull();
      // single-use code is now spent
      const d = await createTestUser("dave", { grantAccess: false });
      expect((await d.client.rpc("redeem_invite", { p_code: code })).data).toBe(false);
      await deleteTestUser(d);
    } finally {
      await deleteTestUser(c);
    }
  });

  it("a user cannot read invite codes or grant itself access", async () => {
    const r = await b.client.from("invite_codes").select("*");
    expect(r.error).not.toBeNull();
    const g = await b.client.from("app_users").insert({ user_id: b.id, granted_via: "admin" });
    expect(g.error).not.toBeNull();
  });
});
