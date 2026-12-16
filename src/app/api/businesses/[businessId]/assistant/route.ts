import { z } from "zod";
import { route, readJson, dbError } from "@/lib/api/handler";
import { requireMembership } from "@/lib/auth/dal";
import { consumeQuota, resolveProvider, runToolChat, type ChatMessage } from "@/lib/ai/providers";
import { ASSISTANT_TOOLS, createToolExecutor, systemPrompt, trimHistory } from "@/lib/ai/assistant";
import { todayIso } from "@/lib/finance/dates";

type P = { businessId: string };

export const maxDuration = 60;

export const GET = route<P>(async (_req, { params }) => {
  const { supabase, user } = await requireMembership(params.businessId, "viewer");
  const { data, error } = await supabase
    .from("ai_messages")
    .select("id,role,content,citations,created_at")
    .eq("business_id", params.businessId)
    .eq("user_id", user.id)
    .order("created_at", { ascending: true })
    .limit(100);
  dbError(error);
  return { messages: data ?? [] };
});

const bodySchema = z.object({ message: z.string().trim().min(1).max(2000) });

export const POST = route<P>(async (req, { params }) => {
  const { supabase, user, business } = await requireMembership(params.businessId, "viewer");
  const { message } = await readJson(req, bodySchema);
  const provider = await resolveProvider(user.id);
  await consumeQuota(user.id, provider);

  const { data: past } = await supabase
    .from("ai_messages")
    .select("role,content")
    .eq("business_id", params.businessId)
    .eq("user_id", user.id)
    .order("created_at", { ascending: false })
    .limit(12);
  const history: ChatMessage[] = trimHistory([...(past ?? []).reverse().map((m) => ({ role: m.role as "user" | "assistant", content: m.content })), { role: "user", content: message }]);

  const tools = createToolExecutor(supabase, params.businessId);
  const answer = await runToolChat(provider, {
    system: systemPrompt(business, todayIso()),
    history,
    tools: ASSISTANT_TOOLS,
    execute: tools.execute,
  });
  const result = tools.finalize(answer);

  const { error } = await supabase.from("ai_messages").insert([
    { business_id: params.businessId, user_id: user.id, role: "user", content: message },
    { business_id: params.businessId, user_id: user.id, role: "assistant", content: result.content, citations: result.citations },
  ]);
  dbError(error);
  return { reply: { role: "assistant", content: result.content, citations: result.citations, ungrounded: result.ungrounded } };
});

export const DELETE = route<P>(async (_req, { params }) => {
  const { supabase, user } = await requireMembership(params.businessId, "viewer");
  dbError((await supabase.from("ai_messages").delete().eq("business_id", params.businessId).eq("user_id", user.id)).error);
  return { ok: true };
});
