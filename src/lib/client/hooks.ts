"use client";
import { useQuery } from "@tanstack/react-query";
import { api } from "./api";
import { qk } from "./keys";
import type { BusinessSummary, Category, DocumentRow, Me, OverviewData } from "./types";

export const useMe = () => useQuery({ queryKey: qk.me(), queryFn: () => api<Me>("/api/me"), staleTime: 300_000 });

export const useBusinesses = () =>
  useQuery({ queryKey: qk.businesses(), queryFn: () => api<{ businesses: BusinessSummary[] }>("/api/businesses").then((r) => r.businesses) });

/** Never uses placeholder/previous data: a new business id always starts from an empty state. */
export const useOverview = (businessId: string) =>
  useQuery({ queryKey: qk.overview(businessId), queryFn: () => api<OverviewData>(`/api/businesses/${businessId}/overview`) });

export const useCategories = (businessId: string) =>
  useQuery({
    queryKey: qk.categories(businessId),
    queryFn: () => api<{ categories: Category[] }>(`/api/businesses/${businessId}/categories`).then((r) => r.categories),
    staleTime: 300_000,
  });

export const useDocuments = (businessId: string, filter: { direction?: string; status?: string; q?: string; limit?: number }) =>
  useQuery({
    queryKey: qk.documents(businessId, filter),
    queryFn: () => {
      const p = new URLSearchParams();
      for (const [k, v] of Object.entries(filter)) if (v !== undefined && v !== "") p.set(k, String(v));
      return api<{ documents: DocumentRow[]; total: number }>(`/api/businesses/${businessId}/documents?${p}`);
    },
  });
