import { NextResponse } from "next/server";
import { createUserClient } from "@/lib/supabase/server";

/** Relative redirect: stays on whatever host the browser used (custom domain, preview URL, 127.0.0.1). */
const redirectTo = (path: string) => new NextResponse(null, { status: 303, headers: { Location: path } });

/** Completes magic-link and Google sign-in (PKCE code exchange). */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const code = url.searchParams.get("code");
  const next = url.searchParams.get("next");
  const safeNext = next && next.startsWith("/") && !next.startsWith("//") ? next : "/app";
  if (code) {
    const supabase = await createUserClient();
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error) return redirectTo(safeNext);
  }
  return redirectTo("/login?error=link");
}
