"use client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useEffect, useState, type ReactNode } from "react";
import { requestPersistentStorage } from "@/lib/local/db";

export function makeQueryClient() {
  return new QueryClient({
    defaultOptions: {
      // Data lives on this device, so reads are instant; no need to refetch on focus.
      queries: { staleTime: 30_000, retry: 0, refetchOnWindowFocus: false, networkMode: "always" },
      mutations: { networkMode: "always" },
    },
  });
}

export function Providers({ children }: { children: ReactNode }) {
  const [client] = useState(makeQueryClient);
  useEffect(() => {
    // Ask the browser to keep this app's data even when storage runs low.
    requestPersistentStorage().catch(() => {});
  }, []);
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}
