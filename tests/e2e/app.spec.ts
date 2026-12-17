import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";

const shots = "test-results/screens";
test.describe.configure({ mode: "serial" });

test("single-user flow: demo, every tab, second business, switching, data kept after reload", async ({ page }) => {
  page.on("pageerror", (e) => console.log("PAGEERROR", e.message));
  await page.goto("/");
  await expect(page).toHaveURL(/\/app\/new\?first=1/);
  await expect(page.getByText(/Σύνδεση|Κωδικός πρόσκλησης/)).toHaveCount(0);
  await page.screenshot({ path: `${shots}/01-first-run.png`, fullPage: true });

  await page.getByRole("button", { name: "Άνοιγμα demo επιχείρησης" }).click();
  await expect(page).toHaveURL(/\/app\/b\/[0-9a-f-]{36}$/);
  const demoUrl = page.url();
  await expect(page.getByRole("heading", { name: "Διαθέσιμο ταμείο" })).toBeVisible();
  await expect(page.getByText("Πραγματικό καθαρό κέρδος")).toBeVisible();
  await page.screenshot({ path: `${shots}/02-overview.png`, fullPage: true });

  await page.getByRole("link", { name: /Κινήσεις/ }).click();
  await page.getByRole("tab", { name: "Προς έλεγχο" }).click();
  const confirm = page.getByRole("button", { name: "Επιβεβαίωση" }).first();
  await expect(confirm).toBeVisible();
  await page.getByLabel("Κατηγορία").first().selectOption({ index: 1 });
  await confirm.click();
  await expect(page.getByText(/Ο κανόνας εφαρμόστηκε/)).toBeVisible();
  await page.screenshot({ path: `${shots}/03-review.png` });

  await page.getByRole("link", { name: "Φόροι" }).click();
  await expect(page.getByRole("heading", { name: "Κουμπαράς φόρων" })).toBeVisible();
  await page.screenshot({ path: `${shots}/04-taxes.png`, fullPage: true });

  await page.getByRole("link", { name: "Βοηθός" }).click();
  await expect(page.getByText(/Ο βοηθός δεν έχει ρυθμιστεί/)).toBeVisible();

  // Data survives a full reload: it lives in IndexedDB on this device.
  await page.goto(demoUrl);
  await page.reload();
  await expect(page.getByRole("heading", { name: "Διαθέσιμο ταμείο" })).toBeVisible();
  await expect(page.getByRole("button", { name: /Γραφιστικό Στούντιο/ })).toBeVisible();

  // Second business through the wizard, then switch back.
  await page.getByRole("button", { name: /Αλλαγή επιχείρησης/ }).click();
  await page.getByRole("button", { name: "Προσθήκη επιχείρησης" }).click();
  await page.getByLabel("Όνομα επιχείρησης").fill("Καφέ Λήμνος");
  await page.getByRole("button", { name: "Συνέχεια" }).click();
  await page.getByRole("radio", { name: "Ι.Κ.Ε." }).click();
  await page.getByRole("button", { name: "Συνέχεια" }).click();
  await page.getByRole("radio", { name: /ΦΠΑ ανά μήνα/ }).click();
  await page.getByRole("button", { name: "Συνέχεια" }).click();
  await page.getByRole("button", { name: "Δημιουργία επιχείρησης" }).click();
  await expect(page).toHaveURL(/\/app\/b\/[0-9a-f-]{36}$/);
  expect(page.url()).not.toBe(demoUrl);
  await expect(page.getByText("0,00 €").first()).toBeVisible();

  await page.getByRole("button", { name: /Αλλαγή επιχείρησης/ }).click();
  await page.screenshot({ path: `${shots}/05-switcher.png` });
  await page.getByRole("button", { name: /Γραφιστικό Στούντιο/ }).click();
  await expect(page).toHaveURL(demoUrl);

  await page.goto("/app/all");
  await expect(page.getByText("Καφέ Λήμνος")).toBeVisible();
  await page.screenshot({ path: `${shots}/06-consolidated.png`, fullPage: true });
});

test("backup on one device, restore on a fresh one", async ({ page, browser }) => {
  await page.goto("/app");
  await expect(page).toHaveURL(/\/app\/new/);
  await page.getByRole("button", { name: "Άνοιγμα demo επιχείρησης" }).click();
  await expect(page.getByRole("heading", { name: "Διαθέσιμο ταμείο" })).toBeVisible();
  const amount = await page.locator("main p.num").first().textContent();
  await page.goto(page.url() + "/settings");
  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "Λήψη αντιγράφου" }).click();
  const download = await downloadPromise;
  const path = await download.path();
  const json = await readFile(path, "utf8");
  expect(JSON.parse(json)).toMatchObject({ app: "tameio", format: 1 });

  const fresh = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const other = await fresh.newPage();
  await other.goto("/app");
  await expect(other).toHaveURL(/\/app\/new\?first=1/);
  await other.getByLabel("Αρχείο αντιγράφου ασφαλείας").setInputFiles({ name: "backup.json", mimeType: "application/json", buffer: Buffer.from(json) });
  await expect(other).toHaveURL(/\/app\/b\/[0-9a-f-]{36}$/);
  await expect(other.locator("main p.num").first()).toHaveText(amount!);
  await fresh.close();
});

test("PWA: installable and opens offline with data", async ({ page, context, request }) => {
  const manifest = await (await request.get("/manifest.webmanifest")).json();
  expect(manifest).toMatchObject({ display: "standalone", start_url: "/app", lang: "el" });
  for (const icon of manifest.icons) expect((await request.get(icon.src)).status()).toBe(200);
  expect((await request.get("/sw.js")).headers()["cache-control"]).toContain("no-cache");

  await page.goto("/app");
  await page.getByRole("button", { name: "Άνοιγμα demo επιχείρησης" }).click();
  await expect(page.getByRole("heading", { name: "Διαθέσιμο ταμείο" })).toBeVisible();
  const url = page.url();
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  // Visit once more so the service worker (now controlling the page) caches this screen.
  await page.reload();
  await expect(page.getByRole("heading", { name: "Διαθέσιμο ταμείο" })).toBeVisible();

  await context.setOffline(true);
  await page.goto(url);
  await expect(page.getByRole("heading", { name: "Διαθέσιμο ταμείο" })).toBeVisible();
  await expect(page.getByText("Πραγματικό καθαρό κέρδος")).toBeVisible();
  await page.screenshot({ path: `${shots}/07-offline.png` });
  await context.setOffline(false);
});
