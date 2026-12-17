"use client";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useState } from "react";
import { clsx } from "clsx";
import { ChevronRight, Info } from "lucide-react";
import { useBusinesses, useMe, useOverview } from "@/lib/client/hooks";
import { date, eur, shortDate } from "@/lib/client/format";
import type { OverviewData } from "@/lib/client/types";
import { Disclaimer, Money, Notice, Sheet, Skeleton } from "@/components/ui";

export default function OverviewPage() {
  const { businessId } = useParams<{ businessId: string }>();
  const { data, error, isLoading } = useOverview(businessId);

  if (error) return <div className="p-4"><Notice tone="error">{error.message}</Notice></div>;
  // Render only data that belongs to the business in the URL.
  if (isLoading || !data || data.businessId !== businessId) return <OverviewSkeleton />;

  return (
    <main className="space-y-3 px-4 pt-2" aria-label="Επισκόπηση">
      <CashHero data={data} businessId={businessId} />
      {data.needsReviewCount > 0 ? (
        <Link href={`/app/b/${businessId}/transactions?tab=review`} className="flex items-center justify-between rounded-[var(--radius-card)] bg-coin-wash px-4 py-3 text-sm font-medium text-[#6b4a0e]">
          <span>
            <span className="num font-bold">{data.needsReviewCount}</span> {data.needsReviewCount === 1 ? "κίνηση περιμένει" : "κινήσεις περιμένουν"} έλεγχο
          </span>
          <ChevronRight className="size-4" aria-hidden />
        </Link>
      ) : null}
      <BackupReminder businessId={businessId} />
      <ProfitLedger data={data} />
      <MonthlyProfit data={data} />
      <Forecast data={data} />
      <div className="px-1 pb-4">
        <Disclaimer />
      </div>
    </main>
  );
}

/** Data lives only on this device: nudge for a backup when there is real data and none in 30 days. */
function BackupReminder({ businessId }: { businessId: string }) {
  const { data: me } = useMe();
  const { data: businesses } = useBusinesses();
  const [now] = useState(() => Date.now());
  if (!me || !businesses?.some((b) => !b.is_demo)) return null;
  const last = me.lastBackupAt ? Date.parse(me.lastBackupAt) : 0;
  if (now - last < 30 * 86_400_000) return null;
  return (
    <Link href={`/app/b/${businessId}/settings#backup`} className="flex items-center justify-between rounded-[var(--radius-card)] bg-olive-wash px-4 py-3 text-sm font-medium text-olive-deep">
      <span>{me.lastBackupAt ? "Πέρασε μήνας από το τελευταίο αντίγραφο ασφαλείας" : "Κράτα αντίγραφο ασφαλείας των δεδομένων σου"}</span>
      <ChevronRight className="size-4" aria-hidden />
    </Link>
  );
}

function CashHero({ data, businessId }: { data: OverviewData; businessId: string }) {
  const [explain, setExplain] = useState(false);
  const setAside = data.deductions.reduce((s, d) => s + d.amountCents, 0);
  const balance = data.bankBalanceCents;
  const yours = Math.max(0, data.availableCashCents);
  const scale = Math.max(balance, setAside, 1);
  const yoursPct = balance > 0 ? Math.min(100, (yours / scale) * 100) : 0;
  const statePct = Math.min(100 - yoursPct, (setAside / scale) * 100);

  return (
    <Sheet className="p-5">
      <h1 className="text-sm font-medium text-ink-soft">Διαθέσιμο ταμείο</h1>
      <p className={clsx("num mt-1 text-[2.6rem] font-bold leading-none tracking-tight", data.availableCashCents < 0 ? "text-brick" : "text-ink")}>
        {eur(data.availableCashCents)}
      </p>
      <p className="mt-2 text-sm text-ink-soft">
        {data.hasBankData ? (
          <>
            Από τα <Money cents={balance} className="font-semibold text-ink" /> στην τράπεζα, τα <Money cents={setAside} className="font-semibold text-[#7a5410]" /> είναι του Δημοσίου.
          </>
        ) : (
          <>Χωρίς κινήσεις τράπεζας το ταμείο ξεκινά από το μηδέν.</>
        )}
      </p>

      <div className="mt-4" aria-hidden>
        <div className="flex h-5 overflow-hidden rounded-full bg-line/60">
          <div className="h-full bg-olive" style={{ width: `${yoursPct}%` }} />
          <div className="hatch-coin h-full" style={{ width: `${statePct}%` }} />
        </div>
        <div className="mt-2 flex justify-between text-xs">
          <span className="flex items-center gap-1.5 text-olive-deep">
            <span className="size-2.5 rounded-sm bg-olive" /> Δικά σου
          </span>
          <span className="flex items-center gap-1.5 text-[#7a5410]">
            <span className="hatch-coin size-2.5 rounded-sm" /> Του Δημοσίου
          </span>
        </div>
      </div>

      <button type="button" onClick={() => setExplain((v) => !v)} aria-expanded={explain} className="mt-4 flex items-center gap-1.5 text-sm font-semibold text-olive">
        <Info className="size-4" aria-hidden /> {explain ? "Κλείσιμο" : "Πώς βγαίνει αυτό το ποσό"}
      </button>
      {explain ? (
        <dl className="mt-3 space-y-3 border-t border-line pt-3 text-sm">
          <Row label="Υπόλοιπο τραπεζών" value={balance} />
          {data.deductions.map((d) => (
            <div key={d.key}>
              <Row label={`− ${d.label}`} value={-d.amountCents} />
              <p className="mt-0.5 text-xs text-ink-faint">{d.explanation}</p>
            </div>
          ))}
          <Row label="= Διαθέσιμο" value={data.availableCashCents} strong />
        </dl>
      ) : null}
      {!data.hasBankData ? (
        <Link href={`/app/b/${businessId}/transactions/import`} className="mt-4 inline-flex text-sm font-semibold text-olive underline underline-offset-4">
          Ανέβασε κινήσεις τράπεζας
        </Link>
      ) : null}
    </Sheet>
  );
}

function Row({ label, value, strong }: { label: string; value: number; strong?: boolean }) {
  return (
    <div className={clsx("flex items-baseline justify-between gap-3", strong && "font-bold")}>
      <dt className={strong ? "text-ink" : "text-ink-soft"}>{label}</dt>
      <dd className="num text-ink">{eur(value)}</dd>
    </div>
  );
}

function ProfitLedger({ data }: { data: OverviewData }) {
  return (
    <Sheet>
      <div className="flex items-baseline justify-between">
        <h2 className="font-semibold">Από τον τζίρο στο καθαρό</h2>
        <span className="text-xs text-ink-faint">από {date(data.fiscalYear.from)}</span>
      </div>
      <dl className="mt-3 space-y-2.5 text-[15px]">
        <Row label="Τζίρος (χωρίς ΦΠΑ)" value={data.revenueCents} />
        <Row label="− Έξοδα" value={-data.expensesCents} />
        {data.socialSecurityAccruedCents > 0 ? <Row label="− Εισφορές" value={-data.socialSecurityAccruedCents} /> : null}
        <Row label="− Φόρος (εκτίμηση)" value={-data.estimatedTaxCents} />
        <div className="border-t border-dashed border-line pt-2.5">
          <div className="flex items-baseline justify-between">
            <dt className="font-semibold">Πραγματικό καθαρό κέρδος</dt>
            <dd className={clsx("num text-xl font-bold", data.netProfitCents < 0 ? "text-brick" : "text-olive-deep")}>{eur(data.netProfitCents)}</dd>
          </div>
        </div>
      </dl>
    </Sheet>
  );
}

function MonthlyProfit({ data }: { data: OverviewData }) {
  const max = Math.max(1, ...data.series.map((p) => Math.abs(p.profitCents)));
  return (
    <Sheet>
      <h2 className="font-semibold">Κέρδος ανά μήνα</h2>
      <p className="text-xs text-ink-faint">Έσοδα μείον έξοδα, πριν από φόρους</p>
      <div className="mt-4 grid grid-cols-6 items-end gap-2" style={{ height: 120 }} aria-hidden>
        {data.series.map((p) => (
          <div key={p.key} className="flex h-full flex-col justify-end">
            <div
              className={clsx("w-full rounded-t-md", p.profitCents >= 0 ? "bg-olive" : "bg-brick")}
              style={{ height: `${Math.max(3, (Math.abs(p.profitCents) / max) * 100)}%` }}
              title={`${p.label}: ${eur(p.profitCents)}`}
            />
          </div>
        ))}
      </div>
      <div className="mt-1.5 grid grid-cols-6 gap-2 text-center text-[11px] text-ink-faint" aria-hidden>
        {data.series.map((p) => (
          <span key={p.key}>{p.label.split(" ")[0]}</span>
        ))}
      </div>
      <table className="sr-only">
        <caption>Κέρδος ανά μήνα</caption>
        <tbody>
          {data.series.map((p) => (
            <tr key={p.key}>
              <th>{p.label}</th>
              <td>{eur(p.profitCents)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Sheet>
  );
}

function Forecast({ data }: { data: OverviewData }) {
  const low = data.forecast.horizons.reduce((m, h) => (h.lowestCents < m.lowestCents ? h : m), data.forecast.horizons[0]);
  return (
    <Sheet>
      <h2 className="font-semibold">Πρόβλεψη ταμείου</h2>
      <div className="mt-3 grid grid-cols-3 gap-2">
        {data.forecast.horizons.map((h) => (
          <div key={h.days} className="rounded-xl bg-paper px-3 py-2.5">
            <p className="text-xs text-ink-faint">σε {h.days} ημέρες</p>
            <Money cents={h.balanceCents} compact className={clsx("mt-0.5 block font-semibold", h.balanceCents < 0 && "text-brick")} />
          </div>
        ))}
      </div>
      {low && low.lowestCents < 0 ? (
        <div className="mt-3">
          <Notice tone="warn">
            Το ταμείο πέφτει στα <Money cents={low.lowestCents} className="font-semibold" /> στις {date(low.lowestOn)}. Κοίτα τις εισπράξεις που καθυστερούν.
          </Notice>
        </div>
      ) : null}
      {data.forecast.upcoming.length ? (
        <ul className="mt-3 divide-y divide-line text-sm">
          {data.forecast.upcoming.slice(0, 5).map((e, i) => (
            <li key={i} className="flex items-center justify-between py-2">
              <span className="text-ink-soft">
                <span className="num mr-2 inline-block w-12 text-ink-faint">{shortDate(e.date)}</span>
                {e.label}
              </span>
              <Money cents={e.amountCents} signed />
            </li>
          ))}
        </ul>
      ) : null}
      <details className="mt-2 text-xs text-ink-faint">
        <summary className="cursor-pointer">Παραδοχές της πρόβλεψης</summary>
        <ul className="mt-1 list-disc space-y-1 pl-4">
          {data.forecast.assumptions.map((a) => (
            <li key={a}>{a}</li>
          ))}
        </ul>
      </details>
    </Sheet>
  );
}

function OverviewSkeleton() {
  return (
    <main className="space-y-3 px-4 pt-2" aria-busy="true" aria-label="Φόρτωση">
      <Skeleton className="h-56" />
      <Skeleton className="h-44" />
      <Skeleton className="h-40" />
    </main>
  );
}
