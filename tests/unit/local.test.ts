import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { handleLocal } from "@/lib/local/handlers";
import { resetMemoryStore } from "@/lib/local/db";
import { exportBackup, importBackup, listBusinessIds, wipeEverything } from "@/lib/local/store";
import { ApiError } from "@/lib/client/errors";

/** The on-device "API": same paths and payloads the screens use, with data in memory for tests. */
const call = <T = Record<string, unknown>>(method: string, path: string, body?: unknown) => handleLocal(method, path, body) as Promise<T>;

async function newBusiness(name: string, legalForm = "individual") {
  const { id } = await call<{ id: string }>("POST", "/api/businesses", { name, afm: "", legalForm, vatRegime: "normal", vatPeriod: "quarterly", socialSecurityMonthlyCents: 0 });
  return id;
}

beforeEach(() => resetMemoryStore());
afterEach(() => vi.unstubAllGlobals());

describe("businesses on this device", () => {
  it("creates, lists, renames and deletes", async () => {
    const id = await newBusiness("Καφέ Λήμνος", "ike");
    const { businesses } = await call<{ businesses: Array<{ id: string; name: string; role: string }> }>("GET", "/api/businesses");
    expect(businesses).toMatchObject([{ id, name: "Καφέ Λήμνος", role: "owner" }]);
    await call("PATCH", `/api/businesses/${id}`, { name: "Καφέ Λήμνος ΙΚΕ", afm: "123456789" });
    expect((await call<{ business: { name: string; afm: string } }>("GET", `/api/businesses/${id}`)).business).toMatchObject({ name: "Καφέ Λήμνος ΙΚΕ", afm: "123456789" });
    const cats = await call<{ categories: unknown[] }>("GET", `/api/businesses/${id}/categories`);
    expect(cats.categories.length).toBeGreaterThan(10);
    await call("DELETE", `/api/businesses/${id}`);
    expect(await listBusinessIds()).toEqual([]);
    await expect(call("GET", `/api/businesses/${id}/overview`)).rejects.toMatchObject({ status: 404 });
  });

  it("rejects invalid input with a 400", async () => {
    await expect(call("POST", "/api/businesses", { name: "", legalForm: "ike", vatRegime: "normal", vatPeriod: "monthly" })).rejects.toBeInstanceOf(ApiError);
    await expect(call("POST", "/api/businesses", { name: "X", afm: "12", legalForm: "ike", vatRegime: "normal", vatPeriod: "monthly" })).rejects.toMatchObject({ status: 400 });
  });
});

describe("isolation between businesses", () => {
  it("a document of A is unreachable through B's paths", async () => {
    const a = await newBusiness("Α");
    const b = await newBusiness("Β");
    const { id: docA } = await call<{ id: string }>("POST", `/api/businesses/${a}/documents`, { direction: "income", issue_date: "2026-03-01", net_cents: 100000, vat_cents: 24000 });
    expect((await call<{ total: number }>("GET", `/api/businesses/${b}/documents`)).total).toBe(0);
    await expect(call("GET", `/api/businesses/${b}/documents/${docA}`)).rejects.toMatchObject({ status: 404 });
    await expect(call("PATCH", `/api/businesses/${b}/documents/${docA}`, { net_cents: 1 })).rejects.toMatchObject({ status: 404 });
    await expect(call("DELETE", `/api/businesses/${b}/documents/${docA}`)).rejects.toMatchObject({ status: 404 });
    const catA = (await call<{ categories: Array<{ id: string; direction: string }> }>("GET", `/api/businesses/${a}/categories`)).categories.find((c) => c.direction === "income")!.id;
    await expect(call("POST", `/api/businesses/${b}/documents`, { direction: "income", issue_date: "2026-03-01", net_cents: 1, vat_cents: 0, category_id: catA })).rejects.toMatchObject({ status: 400 });
    const ovA = await call<{ revenueCents: number; businessId: string }>("GET", `/api/businesses/${a}/overview`);
    const ovB = await call<{ revenueCents: number; businessId: string }>("GET", `/api/businesses/${b}/overview`);
    expect([ovA.businessId, ovA.revenueCents]).toEqual([a, 100000]);
    expect([ovB.businessId, ovB.revenueCents]).toEqual([b, 0]);
  });
});

describe("demo, review queue and rules", () => {
  it("loads a realistic demo and learns a rule from one confirmation", async () => {
    const { id } = await call<{ id: string }>("POST", "/api/businesses/demo");
    const ov = await call<{ revenueCents: number; needsReviewCount: number; hasBankData: boolean }>("GET", `/api/businesses/${id}/overview`);
    expect(ov.revenueCents).toBeGreaterThan(0);
    expect(ov.hasBankData).toBe(true);
    const review = await call<{ documents: Array<{ id: string; counterparty_afm: string; direction: string }>; categories: Array<{ id: string; direction: string }>; transactions: unknown[] }>(
      "GET",
      `/api/businesses/${id}/review`,
    );
    expect(review.documents.length).toBeGreaterThan(0);
    expect(review.transactions.length).toBeGreaterThan(0);
    const first = review.documents[0];
    const sameAfm = review.documents.filter((d) => d.counterparty_afm === first.counterparty_afm).length;
    const cat = review.categories.find((c) => c.direction === first.direction)!.id;
    const res = await call<{ applied: number }>("POST", `/api/businesses/${id}/review`, { kind: "document", action: "categorize", id: first.id, categoryId: cat, remember: true });
    expect(res.applied).toBe(sameAfm - 1);
    const after = await call<{ documents: Array<{ counterparty_afm: string }> }>("GET", `/api/businesses/${id}/review`);
    expect(after.documents.some((d) => d.counterparty_afm === first.counterparty_afm)).toBe(false);
    // A new document from the same supplier is categorised by the rule automatically.
    const { id: newDoc } = await call<{ id: string }>("POST", `/api/businesses/${id}/documents`, {
      direction: first.direction,
      issue_date: "2026-12-01",
      counterparty_afm: first.counterparty_afm,
      net_cents: 1000,
      vat_cents: 240,
    });
    expect((await call<{ document: { category_id: string; status: string } }>("GET", `/api/businesses/${id}/documents/${newDoc}`)).document).toMatchObject({ category_id: cat, status: "confirmed" });
  });
});

describe("bank import", () => {
  it("matches payments to invoices and skips duplicates on re-import", async () => {
    const id = await newBusiness("Τράπεζα");
    const { id: inv } = await call<{ id: string }>("POST", `/api/businesses/${id}/documents`, { direction: "income", issue_date: "2026-02-01", net_cents: 100000, vat_cents: 24000, paid: false });
    const rows = [
      { bookedOn: "2026-02-10", description: "ΕΜΒΑΣΜΑ ΠΕΛΑΤΗ", amountCents: 124000 },
      { bookedOn: "2026-02-11", description: "ΠΡΟΜΗΘΕΙΑ", amountCents: -350 },
      { bookedOn: "2026-02-11", description: "ΠΡΟΜΗΘΕΙΑ", amountCents: -350 },
    ];
    const first = await call<{ accountId: string; inserted: number; matched: number; needsReview: number }>("POST", `/api/businesses/${id}/bank`, {
      account: { name: "Τρεχούμενος", openingBalanceCents: 50000, openingDate: "2026-01-31" },
      rows,
    });
    expect(first).toMatchObject({ inserted: 3, matched: 1, needsReview: 2 });
    const again = await call<{ inserted: number; duplicates: number }>("POST", `/api/businesses/${id}/bank`, { account: { id: first.accountId }, rows });
    expect(again).toMatchObject({ inserted: 0, duplicates: 3 });
    expect((await call<{ document: { paid: boolean } }>("GET", `/api/businesses/${id}/documents/${inv}`)).document.paid).toBe(true);
    const ov = await call<{ bankBalanceCents: number }>("GET", `/api/businesses/${id}/overview`);
    expect(ov.bankBalanceCents).toBe(50000 + 124000 - 700);
  });
});

describe("tax profile versions", () => {
  it("adds a version and refuses a different legal form", async () => {
    const id = await newBusiness("Προφίλ", "ike");
    const { versions } = await call<{ versions: Array<{ settings: Record<string, unknown> }> }>("GET", `/api/businesses/${id}/tax-profile`);
    const settings = { ...versions[0].settings, socialSecurityMonthlyCents: 30000 };
    await call("POST", `/api/businesses/${id}/tax-profile`, { validFrom: "2026-06-01", settings });
    expect((await call<{ versions: unknown[] }>("GET", `/api/businesses/${id}/tax-profile`)).versions).toHaveLength(2);
    await expect(call("POST", `/api/businesses/${id}/tax-profile`, { validFrom: "2026-07-01", settings: { ...settings, legalForm: "ae" } })).rejects.toMatchObject({ status: 400 });
  });
});

describe("myDATA through the relay", () => {
  it("imports new documents once and ignores cancelled ones", async () => {
    const id = await newBusiness("myDATA");
    const invoice = (mark: string, direction: "income" | "expense") => ({
      mark,
      direction,
      docType: "1.1",
      series: "Α",
      number: mark.slice(-2),
      issueDate: "2026-11-02",
      counterpartyAfm: "094019245",
      counterpartyName: "ΔΕΗ Α.Ε.",
      netCents: 10000,
      vatCents: 2400,
      vatBreakdown: [{ rateBp: 2400, netCents: 10000, vatCents: 2400 }],
    });
    const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body));
      const payload =
        body.side === "received"
          ? { invoices: [invoice("400000000001", "expense"), invoice("400000000002", "expense")], cancelledMarks: ["400000000002"] }
          : { invoices: [invoice("400000000003", "income")], cancelledMarks: [] };
      return new Response(JSON.stringify(payload), { status: 200 });
    });
    vi.stubGlobal("fetch", fetchMock);
    await call("PUT", `/api/businesses/${id}/mydata`, { userId: "user", subscriptionKey: "0123456789abcdef" });
    const first = await call<{ imported: number; cancelled: number }>("POST", `/api/businesses/${id}/mydata/sync`);
    expect(first).toMatchObject({ imported: 3, cancelled: 1 });
    const second = await call<{ imported: number }>("POST", `/api/businesses/${id}/mydata/sync`);
    expect(second.imported).toBe(0);
    expect((await call<{ total: number }>("GET", `/api/businesses/${id}/documents`)).total).toBe(2);
    expect(fetchMock.mock.calls.every(([url]) => url === "/api/mydata/fetch")).toBe(true);
    const status = await call<{ connected: boolean; status: Record<string, unknown> }>("GET", `/api/businesses/${id}/mydata`);
    expect(status.connected).toBe(true);
    expect(JSON.stringify(status)).not.toContain("0123456789abcdef");
  });

  it("refuses credentials the relay rejects", async () => {
    const id = await newBusiness("Λάθος");
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: "no" }), { status: 400 })));
    await expect(call("PUT", `/api/businesses/${id}/mydata`, { userId: "user", subscriptionKey: "0123456789abcdef" })).rejects.toMatchObject({ status: 400 });
    expect((await call<{ connected: boolean }>("GET", `/api/businesses/${id}/mydata`)).connected).toBe(false);
  });
});

describe("AI without a key", () => {
  it("asks for a key instead of failing", async () => {
    const id = await newBusiness("AI");
    await expect(call("POST", `/api/businesses/${id}/assistant`, { message: "Πόσο ΦΠΑ;" })).rejects.toMatchObject({ status: 412 });
  });
});

describe("backup", () => {
  it("round-trips every business and leaves keys out unless asked", async () => {
    const { id } = await call<{ id: string }>("POST", "/api/businesses/demo");
    await call("PUT", "/api/me/ai-key", { provider: "gemini", apiKey: "AIza-test-key-0000000000000" });
    const plain = await exportBackup({ includeKeys: false });
    expect(plain).not.toContain("AIza-test-key");
    const withKeys = await exportBackup({ includeKeys: true });
    const before = await call<{ revenueCents: number }>("GET", `/api/businesses/${id}/overview`);
    await wipeEverything();
    expect(await listBusinessIds()).toEqual([]);
    expect(await importBackup(withKeys)).toEqual({ businesses: 1 });
    expect((await call<{ revenueCents: number }>("GET", `/api/businesses/${id}/overview`)).revenueCents).toBe(before.revenueCents);
    expect((await call<{ ai: { ownKeyProvider: string } }>("GET", "/api/me")).ai.ownKeyProvider).toBe("gemini");
    await expect(importBackup("{not json")).rejects.toThrow(/αντίγραφο/);
    await expect(importBackup(JSON.stringify({ app: "other" }))).rejects.toThrow(/αντίγραφο/);
  });
});
