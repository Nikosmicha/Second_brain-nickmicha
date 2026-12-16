import "server-only";
import { cache } from "react";
import { z } from "zod";
import { createUserClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { adminEmails } from "@/lib/env";
import { forbidden, HttpError, notFound, unauthorized } from "@/lib/api/errors";
import { supabaseConfigured } from "@/lib/config";

export type Role = "owner" | "editor" | "viewer";
const RANK: Record<Role, number> = { owner: 3, editor: 2, viewer: 1 };

export interface SessionUser {
  id: string;
  email: string | null;
  isAdmin: boolean;
}

/** The signed-in user, verified against the auth server's signing keys (not just the cookie). */
export const getSessionUser = cache(async (): Promise<SessionUser | null> => {
  if (!supabaseConfigured) throw new HttpError(503, "Η εφαρμογή δεν έχει συνδεθεί ακόμα με βάση δεδομένων.", "not_configured");
  const supabase = await createUserClient();
  const { data, error } = await supabase.auth.getClaims();
  if (error || !data?.claims?.sub) return null;
  const email = typeof data.claims.email === "string" ? data.claims.email.toLowerCase() : null;
  return { id: data.claims.sub, email, isAdmin: !!email && adminEmails().includes(email) };
});

export async function requireUser(): Promise<SessionUser> {
  const user = await getSessionUser();
  if (!user) throw unauthorized();
  return user;
}

/**
 * Whether the user may use the app. Admins are let in automatically; everyone else needs a
 * redeemed invite code unless invites are switched off.
 */
export const hasAppAccess = cache(async (user: SessionUser): Promise<boolean> => {
  const supabase = await createUserClient();
  const { data } = await supabase.from("app_users").select("user_id").eq("user_id", user.id).maybeSingle();
  if (data) return true;
  const admin = createAdminClient();
  if (user.isAdmin) {
    await admin.from("app_users").upsert({ user_id: user.id, granted_via: "admin" }, { onConflict: "user_id" });
    return true;
  }
  const { data: setting } = await admin.from("app_settings").select("value").eq("key", "invite_required").maybeSingle();
  if (setting && setting.value === false) {
    await admin.from("app_users").upsert({ user_id: user.id, granted_via: "open" }, { onConflict: "user_id" });
    return true;
  }
  return false;
});

export async function requireAppUser(): Promise<SessionUser> {
  const user = await requireUser();
  if (!(await hasAppAccess(user))) throw forbidden("Χρειάζεται κωδικός πρόσκλησης");
  return user;
}

const uuid = z.string().uuid();

/**
 * Server-side ownership check. The business id comes from the URL and is never trusted:
 * it must name a business the signed-in user is a member of with at least `minRole`.
 * Returns a user-scoped client so every following query is also filtered by RLS.
 */
export async function requireMembership(businessId: string, minRole: Role = "viewer") {
  const user = await requireAppUser();
  if (!uuid.safeParse(businessId).success) throw notFound("Η επιχείρηση δεν βρέθηκε");
  const supabase = await createUserClient();
  const { data, error } = await supabase
    .from("business_members")
    .select("role, businesses!inner(id, name, afm, legal_form, is_demo)")
    .eq("business_id", businessId)
    .eq("user_id", user.id)
    .maybeSingle();
  if (error || !data) throw notFound("Η επιχείρηση δεν βρέθηκε");
  const role = data.role as Role;
  if (RANK[role] < RANK[minRole]) throw forbidden("Ο ρόλος σας δεν επιτρέπει αυτή την ενέργεια");
  const business = data.businesses as unknown as { id: string; name: string; afm: string | null; legal_form: string; is_demo: boolean };
  return { user, supabase, role, business };
}
