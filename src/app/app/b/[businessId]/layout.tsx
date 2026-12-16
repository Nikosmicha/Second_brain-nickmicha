"use client";
import { useEffect } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import { useQueryClient } from "@tanstack/react-query";
import { useBusinesses, useOverview } from "@/lib/client/hooks";
import { lastBusiness, purgeOtherBusinesses } from "@/lib/client/keys";
import { BusinessSwitcher } from "@/components/business-switcher";
import { BottomNav } from "@/components/bottom-nav";
import { EmptyState, Skeleton } from "@/components/ui";

export default function BusinessLayout({ children }: { children: React.ReactNode }) {
  const { businessId } = useParams<{ businessId: string }>();
  const client = useQueryClient();
  const { data: businesses, isLoading } = useBusinesses();
  const business = businesses?.find((b) => b.id === businessId);
  const { data: overview } = useOverview(businessId);

  // Switching business: drop every cached query of the previous one before anything renders from it.
  useEffect(() => {
    purgeOtherBusinesses(client, businessId);
    if (business) lastBusiness.set(businessId);
  }, [client, businessId, business]);

  if (!isLoading && businesses && !business) {
    return (
      <main className="mx-auto max-w-lg p-5">
        <EmptyState
          title="Η επιχείρηση δεν βρέθηκε"
          body="Ίσως διαγράφηκε ή δεν έχετε πρόσβαση σε αυτήν."
          action={
            <Link className="font-semibold text-olive" href="/app">
              Πίσω στις επιχειρήσεις μου
            </Link>
          }
        />
      </main>
    );
  }

  return (
    <div className="mx-auto min-h-dvh max-w-lg pb-24" data-business={businessId}>
      <header className="sticky top-0 z-20 flex items-center justify-between gap-2 bg-paper/95 px-4 pb-2 pt-[max(env(safe-area-inset-top),12px)] backdrop-blur">
        {business ? <BusinessSwitcher currentId={businessId} currentName={business.name} /> : <Skeleton className="h-10 w-48" />}
        {business?.is_demo ? <span className="rounded-full bg-coin-wash px-2.5 py-1 text-xs font-semibold text-[#7a5410]">Demo</span> : null}
      </header>
      <div key={businessId}>{children}</div>
      <BottomNav businessId={businessId} reviewCount={overview?.businessId === businessId ? overview.needsReviewCount : undefined} />
    </div>
  );
}
