"use client";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { ChevronRight } from "lucide-react";
import { clsx } from "clsx";
import { api } from "@/lib/client/api";
import { qk } from "@/lib/client/keys";
import { eur } from "@/lib/client/format";
import { Disclaimer, Money, Notice, Sheet, Skeleton } from "@/components/ui";

interface Item {
  id: string;
  name: string;
  isDemo: boolean;
  revenueCents: number;
  operatingProfitCents: number;
  estimatedTaxCents: number;
  netProfitCents: number;
  vatOwedCents: number;
  availableCashCents: number;
  needsReviewCount: number;
}
interface Data {
  businesses: Item[];
  totals: { revenueCents: number; operatingProfitCents: number; netProfitCents: number; bankBalanceCents: number; availableCashCents: number; needsReviewCount: number };
}

export default function ConsolidatedPage() {
  const { data, error, isLoading } = useQuery({ queryKey: qk.consolidated(), queryFn: () => api<Data>("/api/consolidated") });
  return (
    <main className="mx-auto max-w-lg space-y-3 px-4 pb-10 pt-[max(env(safe-area-inset-top),16px)]">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold">Όλες οι επιχειρήσεις</h1>
        <Link href="/app" className="text-sm font-semibold text-olive">Πίσω</Link>
      </div>
      {error ? <Notice tone="error">{error.message}</Notice> : null}
      {isLoading || !data ? (
        <Skeleton className="h-64" />
      ) : (
        <>
          <Sheet className="p-5">
            <p className="text-sm text-ink-soft">Διαθέσιμο ταμείο, όλες μαζί</p>
            <p className={clsx("num mt-1 text-4xl font-bold", data.totals.availableCashCents < 0 && "text-brick")}>{eur(data.totals.availableCashCents)}</p>
            <dl className="mt-4 grid grid-cols-2 gap-3 text-sm">
              <div><dt className="text-ink-faint">Τζίρος χρήσης</dt><dd className="num font-semibold">{eur(data.totals.revenueCents)}</dd></div>
              <div><dt className="text-ink-faint">Καθαρό κέρδος</dt><dd className="num font-semibold">{eur(data.totals.netProfitCents)}</dd></div>
            </dl>
          </Sheet>
          <ul className="space-y-2">
            {data.businesses.map((b) => (
              <li key={b.id}>
                <Link href={`/app/b/${b.id}`} className="block rounded-[var(--radius-card)] bg-sheet p-4">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold">{b.name}</span>
                    <ChevronRight className="size-4 text-ink-faint" aria-hidden />
                  </div>
                  <dl className="mt-2 grid grid-cols-3 gap-2 text-xs">
                    <div><dt className="text-ink-faint">Τζίρος</dt><dd><Money cents={b.revenueCents} compact className="text-sm font-semibold" /></dd></div>
                    <div><dt className="text-ink-faint">Φόροι (εκτ.)</dt><dd><Money cents={b.estimatedTaxCents + b.vatOwedCents} compact className="text-sm font-semibold text-[#7a5410]" /></dd></div>
                    <div><dt className="text-ink-faint">Διαθέσιμο</dt><dd><Money cents={b.availableCashCents} compact className={clsx("text-sm font-semibold", b.availableCashCents < 0 && "text-brick")} /></dd></div>
                  </dl>
                  {b.needsReviewCount ? <p className="mt-2 text-xs font-semibold text-coin">{b.needsReviewCount} προς έλεγχο</p> : null}
                </Link>
              </li>
            ))}
          </ul>
          <Disclaimer>Τα ποσά αθροίζονται για εποπτεία. Κάθε επιχείρηση φορολογείται χωριστά, γι’ αυτό οι φόροι εμφανίζονται ανά επιχείρηση.</Disclaimer>
        </>
      )}
    </main>
  );
}
