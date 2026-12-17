import { NextResponse } from "next/server";
import { z } from "zod";
import { fetchMyData, MyDataError } from "@/lib/mydata/client";

/**
 * Stateless relay to AADE's myDATA REST API. Browsers cannot call AADE directly (no CORS), so the
 * device sends its own credentials here for one request; nothing is stored or logged.
 */
const schema = z.object({
  userId: z.string().trim().min(1).max(100),
  subscriptionKey: z.string().trim().min(10).max(200),
  environment: z.enum(["production", "sandbox"]).default("production"),
  side: z.enum(["received", "transmitted"]),
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});

export const maxDuration = 60;

const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });

export async function POST(req: Request) {
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return json({ error: "Μη έγκυρα στοιχεία." }, 400);
  const { userId, subscriptionKey, environment, side, from, to } = parsed.data;
  const days = (Date.parse(to) - Date.parse(from)) / 86_400_000;
  if (days < 0 || days > 800) return json({ error: "Το διάστημα πρέπει να είναι έως δύο χρόνια." }, 400);
  try {
    const page = await fetchMyData({ userId, subscriptionKey }, environment, side, { from, to });
    return json({ invoices: page.invoices, cancelledMarks: page.cancelledMarks });
  } catch (e) {
    if (e instanceof MyDataError) return json({ error: e.message }, e.status === 401 || e.status === 403 ? 400 : 502);
    return json({ error: "Αποτυχία επικοινωνίας με την ΑΑΔΕ." }, 502);
  }
}
