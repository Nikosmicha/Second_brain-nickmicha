"use client";
import { ApiError } from "./errors";
import { handleLocal, matchLocal } from "@/lib/local/handlers";

export { ApiError };

/**
 * The screens talk to this function. Every app path is answered on this device (see
 * lib/local/handlers); anything else (only the myDATA relay) goes to the network.
 */
export async function api<T>(path: string, init?: RequestInit & { json?: unknown }): Promise<T> {
  const method = (init?.method ?? "GET").toUpperCase();
  const pathname = path.split("?")[0];
  if (matchLocal(method, pathname)) {
    const body = init?.json !== undefined ? init.json : init?.body;
    try {
      return (await handleLocal(method, path, body)) as T;
    } catch (e) {
      if (e instanceof ApiError) throw e;
      console.error("[local]", method, pathname, e);
      throw new ApiError(500, "Κάτι πήγε στραβά. Δοκίμασε ξανά.", "local");
    }
  }
  const res = await fetch(path, {
    ...init,
    headers: { ...(init?.json !== undefined ? { "Content-Type": "application/json" } : {}), ...(init?.headers ?? {}) },
    body: init?.json !== undefined ? JSON.stringify(init.json) : init?.body,
    cache: "no-store",
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, body.error ?? "Κάτι πήγε στραβά.", body.code);
  return body as T;
}
