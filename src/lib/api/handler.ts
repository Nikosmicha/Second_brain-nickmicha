import "server-only";
import { NextResponse } from "next/server";
import { z, ZodError } from "zod";
import { HttpError } from "./errors";

type Handler<P> = (req: Request, ctx: { params: P }) => Promise<unknown>;

/** Wraps a route handler: JSON responses, no caching, uniform error shape. */
export function route<P = Record<string, string>>(fn: Handler<P>) {
  return async (req: Request, ctx: { params: Promise<P> }) => {
    try {
      const params = await ctx.params;
      const result = await fn(req, { params });
      if (result instanceof Response) return result;
      return NextResponse.json(result ?? { ok: true }, { headers: { "Cache-Control": "no-store" } });
    } catch (err) {
      if (err instanceof HttpError) {
        return NextResponse.json({ error: err.message, code: err.code }, { status: err.status, headers: { "Cache-Control": "no-store" } });
      }
      if (err instanceof ZodError) {
        return NextResponse.json(
          { error: "Μη έγκυρα στοιχεία", code: "validation", issues: err.issues.map((i) => ({ path: i.path.join("."), message: i.message })) },
          { status: 400 },
        );
      }
      console.error("[api]", req.method, new URL(req.url).pathname, err);
      return NextResponse.json({ error: "Κάτι πήγε στραβά. Δοκιμάστε ξανά." , code: "server" }, { status: 500 });
    }
  };
}

export async function readJson<T>(req: Request, schema: z.ZodType<T>): Promise<T> {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    body = undefined;
  }
  return schema.parse(body);
}

/** Supabase/PostgREST error → HttpError without leaking internals. */
export function dbError(error: { code?: string; message: string } | null): never | void {
  if (!error) return;
  if (error.code === "42501") throw new HttpError(403, "Δεν έχετε πρόσβαση", "forbidden");
  if (error.code === "23505") throw new HttpError(409, "Υπάρχει ήδη εγγραφή με αυτά τα στοιχεία", "duplicate");
  if (error.code === "23503") throw new HttpError(400, "Μη έγκυρη αναφορά", "bad_reference");
  if (error.code === "23514" || error.code === "22P02") throw new HttpError(400, "Μη έγκυρα στοιχεία", "validation");
  throw new Error(`database error ${error.code}: ${error.message}`);
}
