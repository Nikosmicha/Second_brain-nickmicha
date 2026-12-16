"use client";
import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { useBusinesses } from "@/lib/client/hooks";
import { lastBusiness } from "@/lib/client/keys";
import { Notice, Skeleton } from "@/components/ui";

export default function AppHome() {
  const router = useRouter();
  const { data, error } = useBusinesses();
  useEffect(() => {
    if (!data) return;
    if (data.length === 0) {
      router.replace("/app/new?first=1");
      return;
    }
    const last = lastBusiness.get();
    const target = data.find((b) => b.id === last) ?? data[0];
    router.replace(`/app/b/${target.id}`);
  }, [data, router]);
  return (
    <main className="mx-auto max-w-lg p-5">
      {error ? <Notice tone="error">{error.message}</Notice> : <Skeleton className="h-40" />}
    </main>
  );
}
