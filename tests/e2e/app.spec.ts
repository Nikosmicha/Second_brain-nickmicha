import { expect, test } from "@playwright/test";
import { deleteUserByEmail, newInviteCode, signIn } from "./helpers";

const stamp = Date.now().toString(36);
const alice = `alice-${stamp}@e2e.local`;
const bob = `bob-${stamp}@e2e.local`;
const shots = "test-results/screens";

test.describe.configure({ mode: "serial" });

test.afterAll(async () => {
  await deleteUserByEmail(alice);
  await deleteUserByEmail(bob);
});

let demoUrl = "";

test("new user: invite gate, demo business, tabs, second business and switching", async ({ page }) => {
  page.on("pageerror", (e) => console.log("PAGEERROR", (e.stack ?? e.message).slice(0, 1200)));
  await signIn(page, alice);

  // Not an admin: the invite gate comes first.
  await expect(page).toHaveURL(/\/invite/);
  await page.getByLabel("Κωδικός").fill("WRONG-CODE1");
  await page.getByRole("button", { name: "Συνέχεια" }).click();
  await expect(page.getByText(/δεν είναι έγκυρος/)).toBeVisible();
  await page.getByLabel("Κωδικός").fill(await newInviteCode());
  await page.getByRole("button", { name: "Συνέχεια" }).click();

  // First visit: onboarding with the one-click demo.
  await expect(page).toHaveURL(/\/app\/new\?first=1/);
  await page.screenshot({ path: `${shots}/01-onboarding.png`, fullPage: true });
  await page.getByRole("button", { name: "Άνοιγμα demo επιχείρησης" }).click();
  await expect(page).toHaveURL(/\/app\/b\/[0-9a-f-]{36}$/);
  demoUrl = page.url();
  await expect(page.getByRole("heading", { name: "Διαθέσιμο ταμείο" })).toBeVisible();
  await expect(page.getByText("Πραγματικό καθαρό κέρδος")).toBeVisible();
  await expect(page.getByText("Demo", { exact: true })).toBeVisible();
  await page.screenshot({ path: `${shots}/02-overview.png`, fullPage: true });

  await page.getByRole("button", { name: "Πώς βγαίνει αυτό το ποσό" }).click();
  await expect(page.getByText("= Διαθέσιμο")).toBeVisible();

  // Transactions and the review queue.
  await page.getByRole("link", { name: /Κινήσεις/ }).click();
  await expect(page.getByRole("heading", { name: "Κινήσεις" })).toBeVisible();
  await page.screenshot({ path: `${shots}/03-transactions.png`, fullPage: false });
  await page.getByRole("tab", { name: "Προς έλεγχο" }).click();
  const confirm = page.getByRole("button", { name: "Επιβεβαίωση" }).first();
  await expect(confirm).toBeVisible();
  await page.screenshot({ path: `${shots}/04-review.png`, fullPage: false });
  const select = page.getByLabel("Κατηγορία").first();
  await select.selectOption({ index: 1 });
  await confirm.click();
  await expect(page.getByText(/Ο κανόνας εφαρμόστηκε|Επιβεβαίωση/).first()).toBeVisible();

  // Taxes.
  await page.getByRole("link", { name: "Φόροι" }).click();
  await expect(page.getByRole("heading", { name: "Κουμπαράς φόρων" })).toBeVisible();
  await expect(page.getByText("Φόρος εισοδήματος (εκτίμηση χρήσης)")).toBeVisible();
  await page.screenshot({ path: `${shots}/05-taxes.png`, fullPage: true });

  // Assistant without an AI key configured explains how to set it up.
  await page.getByRole("link", { name: "Βοηθός" }).click();
  await expect(page.getByRole("heading", { name: "Βοηθός" })).toBeVisible();
  await page.screenshot({ path: `${shots}/06-assistant.png` });

  // Add a second, empty business through the wizard.
  await page.getByRole("button", { name: /Αλλαγή επιχείρησης/ }).click();
  await page.getByRole("button", { name: "Προσθήκη επιχείρησης" }).click();
  await expect(page).toHaveURL(/\/app\/new/);
  await page.screenshot({ path: `${shots}/07a-new-business.png` });
  await page.getByLabel("Όνομα επιχείρησης").fill("Καφέ Λήμνος");
  await page.getByRole("button", { name: "Συνέχεια" }).click();
  await page.getByRole("radio", { name: "Ι.Κ.Ε." }).click();
  await page.getByRole("button", { name: "Συνέχεια" }).click();
  await page.getByRole("radio", { name: /ΦΠΑ ανά μήνα/ }).click();
  await page.getByRole("button", { name: "Συνέχεια" }).click();
  await page.screenshot({ path: `${shots}/07-wizard.png` });
  await page.getByRole("button", { name: "Δημιουργία επιχείρησης" }).click();
  await expect(page).toHaveURL(/\/app\/b\/[0-9a-f-]{36}$/);
  expect(page.url()).not.toBe(demoUrl);
  await expect(page.getByText("Καφέ Λήμνος").first()).toBeVisible();
  await expect(page.getByRole("heading", { name: "Διαθέσιμο ταμείο" })).toBeVisible();
  await expect(page.getByText("0,00 €").first()).toBeVisible();

  // Switch back with the switcher: the demo's numbers return, the café's header is gone.
  await page.getByRole("button", { name: /Αλλαγή επιχείρησης/ }).click();
  await page.screenshot({ path: `${shots}/08-switcher.png` });
  await page.getByRole("button", { name: /Γραφιστικό Στούντιο/ }).click();
  await expect(page).toHaveURL(demoUrl);
  await expect(page.getByText("Demo", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: /Επιχείρηση: Γραφιστικό Στούντιο/ })).toBeVisible();

  // Consolidated view.
  await page.goto("/app/all");
  await expect(page.getByRole("heading", { name: "Όλες οι επιχειρήσεις" })).toBeVisible();
  await expect(page.getByText("Καφέ Λήμνος")).toBeVisible();
  await page.screenshot({ path: `${shots}/09-consolidated.png`, fullPage: true });
});

test("another user cannot reach the first user's business through the API or the UI", async ({ page }) => {
  expect(demoUrl).not.toBe("");
  const businessId = demoUrl.split("/").pop()!;
  await signIn(page, bob);
  await page.getByLabel("Κωδικός").fill(await newInviteCode());
  await page.getByRole("button", { name: "Συνέχεια" }).click();
  await expect(page).toHaveURL(/\/app\/new/);

  for (const path of ["", "/overview", "/taxes", "/documents", "/review", "/bank", "/assistant", "/mydata", "/tax-profile"]) {
    const res = await page.request.get(`/api/businesses/${businessId}${path}`);
    expect(res.status(), path).toBe(404);
  }
  expect((await page.request.patch(`/api/businesses/${businessId}`, { data: { name: "hacked" } })).status()).toBe(404);
  expect((await page.request.delete(`/api/businesses/${businessId}`)).status()).toBe(404);
  expect((await page.request.post(`/api/businesses/${businessId}/documents`, { data: { direction: "income", issue_date: "2026-01-01", net_cents: 1, vat_cents: 0 } })).status()).toBe(404);
  expect((await page.request.put(`/api/businesses/${businessId}/mydata`, { data: { userId: "x", subscriptionKey: "xxxxxxxxxxxx" } })).status()).toBe(404);
  const list = await (await page.request.get("/api/businesses")).json();
  expect(list.businesses).toEqual([]);

  await page.goto(demoUrl);
  await expect(page.getByText("Η επιχείρηση δεν βρέθηκε")).toBeVisible();
  await expect(page.getByText("Γραφιστικό Στούντιο")).toHaveCount(0);
});

test("PWA: manifest, icons, service worker and offline page", async ({ page, request }) => {
  const manifest = await (await request.get("/manifest.webmanifest")).json();
  expect(manifest).toMatchObject({ display: "standalone", start_url: "/app", lang: "el" });
  expect(manifest.icons.map((i: { sizes: string }) => i.sizes)).toEqual(expect.arrayContaining(["192x192", "512x512"]));
  for (const icon of manifest.icons) expect((await request.get(icon.src)).status()).toBe(200);
  const sw = await request.get("/sw.js");
  expect(sw.status()).toBe(200);
  expect(sw.headers()["cache-control"]).toContain("no-cache");
  expect((await request.get("/offline.html")).status()).toBe(200);

  await page.goto("/login");
  const registered = await page.evaluate(async () => {
    const reg = await navigator.serviceWorker.ready;
    return reg.active?.scriptURL ?? null;
  });
  expect(registered).toContain("/sw.js");
  await page.screenshot({ path: `${shots}/00-login.png` });
});
