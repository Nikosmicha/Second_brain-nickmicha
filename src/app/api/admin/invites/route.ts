import { randomBytes } from "node:crypto";
import { z } from "zod";
import { route, readJson, dbError } from "@/lib/api/handler";
import { requireUser } from "@/lib/auth/dal";
import { createAdminClient } from "@/lib/supabase/admin";
import { forbidden } from "@/lib/api/errors";

async function requireAdmin() {
  const user = await requireUser();
  if (!user.isAdmin) throw forbidden();
  return user;
}

export const GET = route(async () => {
  await requireAdmin();
  const admin = createAdminClient();
  const [codes, setting, users] = await Promise.all([
    admin.from("invite_codes").select("*").order("created_at", { ascending: false }).limit(200),
    admin.from("app_settings").select("value").eq("key", "invite_required").maybeSingle(),
    admin.from("app_users").select("user_id", { count: "exact", head: true }),
  ]);
  dbError(codes.error);
  return { codes: codes.data ?? [], inviteRequired: setting.data?.value !== false, userCount: users.count ?? 0 };
});

const createSchema = z.object({
  note: z.string().trim().max(100).optional(),
  maxUses: z.number().int().min(1).max(1000).default(1),
  expiresInDays: z.number().int().min(1).max(365).nullable().default(30),
});

const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
function newCode() {
  const bytes = randomBytes(10);
  const chars = [...bytes].map((b) => ALPHABET[b % ALPHABET.length]).join("");
  return `${chars.slice(0, 5)}-${chars.slice(5)}`;
}

export const POST = route(async (req) => {
  await requireAdmin();
  const body = await readJson(req, createSchema);
  const code = newCode();
  const expires = body.expiresInDays ? new Date(Date.now() + body.expiresInDays * 86_400_000).toISOString() : null;
  const { error } = await createAdminClient().from("invite_codes").insert({ code, note: body.note ?? null, max_uses: body.maxUses, expires_at: expires });
  dbError(error);
  return { code };
});

const patchSchema = z.union([
  z.object({ code: z.string(), revoked: z.literal(true) }),
  z.object({ inviteRequired: z.boolean() }),
]);

export const PATCH = route(async (req) => {
  await requireAdmin();
  const body = await readJson(req, patchSchema);
  const admin = createAdminClient();
  if ("code" in body) {
    dbError((await admin.from("invite_codes").update({ revoked: true }).eq("code", body.code)).error);
  } else {
    dbError((await admin.from("app_settings").upsert({ key: "invite_required", value: body.inviteRequired })).error);
  }
  return { ok: true };
});
