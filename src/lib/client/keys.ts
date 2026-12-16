/**
 * Every query that returns business data is keyed under ["business", businessId, ...].
 * That makes it impossible for one business's cached data to satisfy another's query, and lets
 * a business switch drop everything that belongs to the previous one.
 */
import type { QueryClient } from "@tanstack/react-query";

export const qk = {
  me: () => ["me"] as const,
  businesses: () => ["businesses"] as const,
  consolidated: () => ["consolidated"] as const,
  business: (id: string) => ["business", id] as const,
  overview: (id: string) => ["business", id, "overview"] as const,
  taxes: (id: string) => ["business", id, "taxes"] as const,
  documents: (id: string, filter: Record<string, string | number | undefined>) => ["business", id, "documents", filter] as const,
  document: (id: string, docId: string) => ["business", id, "document", docId] as const,
  review: (id: string) => ["business", id, "review"] as const,
  bank: (id: string) => ["business", id, "bank"] as const,
  categories: (id: string) => ["business", id, "categories"] as const,
  taxProfile: (id: string) => ["business", id, "tax-profile"] as const,
  assistant: (id: string) => ["business", id, "assistant"] as const,
  mydata: (id: string) => ["business", id, "mydata"] as const,
};

/** Removes cached data of every business except `keepId` (call when switching business). */
export function purgeOtherBusinesses(client: QueryClient, keepId: string | null) {
  client.cancelQueries({ predicate: (q) => q.queryKey[0] === "business" && q.queryKey[1] !== keepId });
  client.removeQueries({ predicate: (q) => q.queryKey[0] === "business" && q.queryKey[1] !== keepId });
  client.removeQueries({ queryKey: qk.consolidated() });
}

const LAST_KEY = "tameio:last-business";
export const lastBusiness = {
  get: () => (typeof window === "undefined" ? null : window.localStorage.getItem(LAST_KEY)),
  set: (id: string) => window.localStorage.setItem(LAST_KEY, id),
  clear: () => window.localStorage.removeItem(LAST_KEY),
};
