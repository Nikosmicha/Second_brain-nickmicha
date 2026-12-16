import { execSync } from "node:child_process";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

/** Reads the local Supabase stack's URL and keys (from `supabase start`). */
export function localSupabase(): { url: string; anonKey: string; serviceKey: string } {
  if (process.env.SUPABASE_TEST_URL && process.env.SUPABASE_TEST_ANON_KEY && process.env.SUPABASE_TEST_SERVICE_KEY) {
    return {
      url: process.env.SUPABASE_TEST_URL,
      anonKey: process.env.SUPABASE_TEST_ANON_KEY,
      serviceKey: process.env.SUPABASE_TEST_SERVICE_KEY,
    };
  }
  const out = execSync("npx supabase status -o json", { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  const json = JSON.parse(out.slice(out.indexOf("{"), out.lastIndexOf("}") + 1));
  return { url: json.API_URL, anonKey: json.ANON_KEY, serviceKey: json.SERVICE_ROLE_KEY };
}

const env = localSupabase();

export function adminClient(): SupabaseClient {
  return createClient(env.url, env.serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
}

export function anonClient(): SupabaseClient {
  return createClient(env.url, env.anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
}

export interface TestUser {
  id: string;
  email: string;
  client: SupabaseClient;
}

export async function createTestUser(label: string, opts: { grantAccess?: boolean } = {}): Promise<TestUser> {
  const admin = adminClient();
  const email = `${label}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@test.local`;
  const password = `pw-${Math.random().toString(36).slice(2)}-X1!`;
  const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (error || !data.user) throw error ?? new Error("no user");
  if (opts.grantAccess !== false) {
    const { error: e2 } = await admin.from("app_users").insert({ user_id: data.user.id, granted_via: "admin" });
    if (e2) throw e2;
  }
  const client = anonClient();
  const { error: e3 } = await client.auth.signInWithPassword({ email, password });
  if (e3) throw e3;
  return { id: data.user.id, email, client };
}

export async function deleteTestUser(user: TestUser | undefined) {
  if (!user) return;
  await adminClient().auth.admin.deleteUser(user.id);
}
