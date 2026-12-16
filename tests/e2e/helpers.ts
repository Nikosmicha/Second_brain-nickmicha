import { expect, type Page } from "@playwright/test";
import { adminClient } from "../integration/supabase-env";

const MAILPIT = "http://127.0.0.1:54324";

/** Signs in through the real magic-link flow, reading the email from the local Mailpit inbox. */
export async function signIn(page: Page, email: string) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByRole("button", { name: "Αποστολή συνδέσμου" }).click();
  await expect(page.getByText(/Στείλαμε σύνδεσμο/)).toBeVisible();
  let link: string | null = null;
  for (let i = 0; i < 40 && !link; i++) {
    const res = await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:${email}`)}`);
    const list = (await res.json()) as { messages: Array<{ ID: string }> };
    if (list.messages?.length) {
      const msg = (await (await fetch(`${MAILPIT}/api/v1/message/${list.messages[0].ID}`)).json()) as { HTML: string; Text: string };
      const m = (msg.HTML || msg.Text).match(/href="([^"]+verify[^"]+)"/) ?? (msg.Text || "").match(/(http\S+verify\S+)/);
      link = m ? m[1].replace(/&amp;/g, "&") : null;
    }
    if (!link) await new Promise((r) => setTimeout(r, 250));
  }
  if (!link) throw new Error(`no magic link for ${email}`);
  await page.goto(link);
}

export async function newInviteCode() {
  const code = `E2E-${Date.now().toString(36).toUpperCase()}`;
  const { error } = await adminClient().from("invite_codes").insert({ code, max_uses: 1 });
  if (error) throw error;
  return code;
}

export async function deleteUserByEmail(email: string) {
  const admin = adminClient();
  const { data } = await admin.auth.admin.listUsers({ perPage: 1000 });
  const u = data.users.find((x) => x.email === email);
  if (u) await admin.auth.admin.deleteUser(u.id);
}
