"use client";
import { useParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { clsx } from "clsx";
import { api } from "@/lib/client/api";
import { qk } from "@/lib/client/keys";
import { date, eur, shortDate } from "@/lib/client/format";
import { formatRate } from "@/lib/finance/money";
import type { Deduction } from "@/lib/client/types";
import { Disclaimer, Money, Notice, Sheet, Skeleton } from "@/components/ui";

interface TaxesData {
  asOf: string;
  profile: { validFrom: string; settings: { legalForm: string; vat: { period: string; regime: string }; sourceNote: string } };
  vat: {
    exempt: boolean;
    period: "monthly" | "quarterly";
    current: { label: string; dueDate: string };
    openOwedCents: number;
    creditCents: number;
    periods: Array<{ key: string; label: string; dueDate: string; outputVatCents: number; inputVatCents: number; nonDeductibleVatCents: number; carriedInCents: number; owedCents: number; paidCents: number; outstandingCents: number }>;
  };
  incomeTax: {
    fiscalYear: { from: string; to: string };
    operatingProfitCents: number;
    socialSecurityAccruedCents: number;
    taxableProfitCents: number;
    incomeTaxCents: number;
    distributionTaxCents: number;
    totalCents: number;
    prepaymentRateBp: number | null;
    brackets: Array<{ fromCents: number; toCents: number | null; rateBp: number; taxedCents: number; taxCents: number }>;
  };
  piggyBank: { totalCents: number; deductions: Deduction[] };
  deadlines: Array<{ date: string; label: string; amountCents: number | null; kind: string }>;
}

export default function TaxesPage() {
  const { businessId } = useParams<{ businessId: string }>();
  const { data, error, isLoading } = useQuery({ queryKey: qk.taxes(businessId), queryFn: () => api<TaxesData>(`/api/businesses/${businessId}/taxes`) });
  if (error) return <div className="p-4"><Notice tone="error">{error.message}</Notice></div>;
  if (isLoading || !data) return <div className="space-y-3 p-4"><Skeleton className="h-48" /><Skeleton className="h-64" /></div>;
  const it = data.incomeTax;
  const piggy = data.piggyBank;

  return (
    <main className="space-y-3 px-4 pt-2">
      <h1 className="text-2xl font-bold">Κουμπαράς φόρων</h1>

      <Sheet className="p-5">
        <p className="text-sm text-ink-soft">Κράτα στην άκρη</p>
        <p className="num mt-1 text-4xl font-bold text-[#7a5410]">{eur(piggy.totalCents)}</p>
        <div className="mt-4 space-y-2">
          {piggy.deductions.map((d) => {
            const pct = piggy.totalCents > 0 ? (d.amountCents / piggy.totalCents) * 100 : 0;
            return (
              <div key={d.key}>
                <div className="flex justify-between text-sm">
                  <span className="text-ink-soft">{d.label}</span>
                  <Money cents={d.amountCents} className="font-semibold" />
                </div>
                <div className="mt-1 h-2 overflow-hidden rounded-full bg-line/60" aria-hidden>
                  <div className="hatch-coin h-full" style={{ width: `${pct}%` }} />
                </div>
              </div>
            );
          })}
        </div>
      </Sheet>

      {data.deadlines.length ? (
        <Sheet>
          <h2 className="font-semibold">Επόμενες προθεσμίες</h2>
          <ol className="mt-2 divide-y divide-line">
            {data.deadlines.slice(0, 6).map((d, i) => (
              <li key={i} className="flex items-center gap-3 py-2.5 text-sm">
                <span className="num w-14 shrink-0 font-semibold">{shortDate(d.date)}</span>
                <span className="flex-1 text-ink-soft">{d.label}</span>
                {d.amountCents !== null ? <Money cents={d.amountCents} className="font-semibold" /> : null}
              </li>
            ))}
          </ol>
        </Sheet>
      ) : null}

      <Sheet>
        <div className="flex items-baseline justify-between">
          <h2 className="font-semibold">ΦΠΑ</h2>
          <span className="text-xs text-ink-faint">{data.vat.exempt ? "Απαλλαγή" : data.vat.period === "monthly" ? "Μηνιαίες δηλώσεις" : "Τριμηνιαίες δηλώσεις"}</span>
        </div>
        {data.vat.exempt ? (
          <p className="mt-2 text-sm text-ink-soft">Η επιχείρηση είναι σε απαλλαγή ΦΠΑ: δεν χρεώνει και δεν εκπίπτει ΦΠΑ. Ο ΦΠΑ των αγορών μετράει ως κόστος.</p>
        ) : (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-ink-faint">
                <tr>
                  <th className="pb-2 font-medium">Περίοδος</th>
                  <th className="pb-2 text-right font-medium">Εκροές</th>
                  <th className="pb-2 text-right font-medium">Εισροές</th>
                  <th className="pb-2 text-right font-medium">Οφειλή</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {[...data.vat.periods].reverse().map((p) => (
                  <tr key={p.key} className={clsx(p.dueDate >= data.asOf && "font-semibold")}>
                    <td className="py-2">
                      {p.label}
                      <span className="block text-xs font-normal text-ink-faint">
                        έως {date(p.dueDate)}
                        {p.paidCents > 0 ? ", πληρώθηκε" : ""}
                        {p.carriedInCents > 0 ? `, πιστωτικό ${eur(p.carriedInCents)}` : ""}
                      </span>
                    </td>
                    <td className="num py-2 text-right">{eur(p.outputVatCents)}</td>
                    <td className="num py-2 text-right">{eur(p.inputVatCents)}</td>
                    <td className="num py-2 text-right">{eur(p.owedCents)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {data.vat.creditCents > 0 ? <p className="mt-2 text-sm text-olive-deep">Πιστωτικό υπόλοιπο για την επόμενη περίοδο: {eur(data.vat.creditCents)}</p> : null}
            <p className="mt-2 text-xs text-ink-faint">Περίοδοι με προθεσμία που πέρασε θεωρούνται εξοφλημένες· σημείωσε την πληρωμή από την ουρά ελέγχου της τράπεζας.</p>
          </div>
        )}
      </Sheet>

      <Sheet>
        <h2 className="font-semibold">Φόρος εισοδήματος (εκτίμηση χρήσης)</h2>
        <dl className="mt-3 space-y-2 text-sm">
          <div className="flex justify-between"><dt className="text-ink-soft">Λειτουργικό κέρδος</dt><dd className="num">{eur(it.operatingProfitCents)}</dd></div>
          {it.socialSecurityAccruedCents > 0 ? <div className="flex justify-between"><dt className="text-ink-soft">− Εισφορές</dt><dd className="num">{eur(-it.socialSecurityAccruedCents)}</dd></div> : null}
          <div className="flex justify-between font-semibold"><dt>Φορολογητέο</dt><dd className="num">{eur(it.taxableProfitCents)}</dd></div>
        </dl>
        <table className="mt-3 w-full text-sm">
          <tbody className="divide-y divide-line">
            {it.brackets.filter((b) => b.taxedCents > 0).map((b, i) => (
              <tr key={i}>
                <td className="py-1.5 text-ink-soft">
                  {b.toCents === null ? `πάνω από ${eur(b.fromCents, true)}` : `${eur(b.fromCents, true)} έως ${eur(b.toCents, true)}`} με {formatRate(b.rateBp)}
                </td>
                <td className="num py-1.5 text-right">{eur(b.taxCents)}</td>
              </tr>
            ))}
            {it.distributionTaxCents > 0 ? (
              <tr><td className="py-1.5 text-ink-soft">Φόρος διανομής κερδών</td><td className="num py-1.5 text-right">{eur(it.distributionTaxCents)}</td></tr>
            ) : null}
            <tr className="font-semibold"><td className="py-2">Σύνολο εκτίμησης</td><td className="num py-2 text-right">{eur(it.totalCents)}</td></tr>
          </tbody>
        </table>
        {it.prepaymentRateBp ? (
          <p className="mt-2 text-xs text-ink-faint">Με την εκκαθάριση ζητείται συνήθως και προκαταβολή {formatRate(it.prepaymentRateBp)} επί του φόρου για την επόμενη χρήση, σύμφωνα με το προφίλ σου.</p>
        ) : null}
      </Sheet>
      <div className="space-y-1 px-1 pb-4">
        <Disclaimer />
        <p className="text-xs text-ink-faint">{data.profile.settings.sourceNote}</p>
      </div>
    </main>
  );
}
