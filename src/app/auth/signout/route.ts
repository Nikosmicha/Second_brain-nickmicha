import { NextResponse } from "next/server";
import { createUserClient } from "@/lib/supabase/server";

export async function POST() {
  const supabase = await createUserClient();
  await supabase.auth.signOut();
  return new NextResponse(null, { status: 303, headers: { Location: "/login" } });
}
