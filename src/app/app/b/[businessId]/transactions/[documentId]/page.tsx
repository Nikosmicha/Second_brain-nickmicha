"use client";
import { useParams, useRouter } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/client/api";
import { qk } from "@/lib/client/keys";
import { date, eur } from "@/lib/client/format";
import { useCategories } from "@/lib/client/hooks";
import { formatRate } from "@/lib/finance/money";
import type { DocumentRow } from "@/lib/client/types";
import { Button, Notice, Select, Sheet, Skeleton } from "@/components/ui";

const SOURCE: Record<string, string> = { manual: "Χειροκίνητα", mydata: "myDATA", ocr: "Φωτογραφία", csv: "Τράπεζα", demo: "Demo" };

export default function DocumentPage() {
  const { businessId, documentId } = useParams<{ businessId: string; documentId: string }>();
  const router = useRouter();
  const client = useQueryClient();
  const { data, error, isLoading } = useQuery({
    queryKey: qk.document(businessId, documentId),
    queryFn: () => api<{ document: DocumentRow & { vat_breakdown: Array<{ rateBp: number; netCents: number; vatCents: number }> }; fileUrl: string | null }>(`/api/businesses/${businessId}/documents/${documentId}`),
  });
  const { data: categories } = useCategories(businessId);
  const patch = useMutation({
    mutationFn: (body: Record<string, unknown>) => api(`/api/businesses/${businessId}/documents/${documentId}`, { method: "PATCH", json: body }),
    onSuccess: () => client.invalidateQueries({ queryKey: qk.business(businessId) }),
  });
  const remove = useMutation({
    mutationFn: () => api(`/api/businesses/${businessId}/documents/${documentId}`, { method: "DELETE" }),
    onSuccess: () => {
      client.invalidateQueries({ queryKey: qk.business(businessId) });
      router.replace(`/app/b/${businessId}/transactions`);
    },
  });

  if (error) return <div className="p-4"><Notice tone="error">{error.message}</Notice></div>;
  if (isLoading || !data) return <div className="p-4"><Skeleton className="h-80" /></div>;
  const d = data.document;
  const rows: Array<[string, string | null]> = [
    ["Ημερομηνία", date(d.issue_date)],
    ["Αριθμός", [d.series, d.number].filter(Boolean).join("-") || null],
    ["ΑΦΜ", d.counterparty_afm],
    ["ΜΑΡΚ", d.mark],
    ["Πηγή", SOURCE[d.source] ?? d.source],
    ["Λήξη", d.due_date ? date(d.due_date) : null],
  ];

  return (
    <main className="space-y-3 px-4 pt-2">
      <Sheet>
        <p className="text-sm text-ink-soft">{d.direction === "income" ? "Έσοδο" : "Έξοδο"}</p>
        <h1 className="mt-0.5 text-xl font-bold">{d.counterparty_name ?? "Χωρίς αντισυμβαλλόμενο"}</h1>
        {d.description ? <p className="text-sm text-ink-soft">{d.description}</p> : null}
        <p className="num mt-3 text-3xl font-bold">{eur(d.total_cents)}</p>
        <dl className="mt-4 space-y-1.5 text-sm">
          <div className="flex justify-between"><dt className="text-ink-soft">Καθαρό</dt><dd className="num">{eur(d.net_cents)}</dd></div>
          {d.vat_breakdown.length > 1
            ? d.vat_breakdown.map((b) => (
                <div key={b.rateBp} className="flex justify-between"><dt className="text-ink-soft">ΦΠΑ {formatRate(b.rateBp)}</dt><dd className="num">{eur(b.vatCents)}</dd></div>
              ))
            : <div className="flex justify-between"><dt className="text-ink-soft">ΦΠΑ{d.vat_breakdown[0] ? ` ${formatRate(d.vat_breakdown[0].rateBp)}` : ""}</dt><dd className="num">{eur(d.vat_cents)}</dd></div>}
          {rows.filter(([, v]) => v).map(([k, v]) => (
            <div key={k} className="flex justify-between gap-3"><dt className="text-ink-soft">{k}</dt><dd className="num truncate">{v}</dd></div>
          ))}
        </dl>
      </Sheet>
      <Sheet className="space-y-3">
        <label className="block text-sm font-medium text-ink-soft" htmlFor="cat">Κατηγορία</label>
        <Select id="cat" value={d.category_id ?? ""} onChange={(e) => patch.mutate({ category_id: e.target.value || null, confirmed: !!e.target.value })}>
          <option value="">Χωρίς κατηγορία</option>
          {(categories ?? []).filter((c) => c.direction === d.direction).map((c) => (
            <option key={c.id} value={c.id}>{c.name}</option>
          ))}
        </Select>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={d.paid} onChange={(e) => patch.mutate({ paid: e.target.checked })} className="size-4 accent-olive" />
          {d.direction === "income" ? "Έχει εισπραχθεί" : "Έχει πληρωθεί"}
        </label>
        {patch.error ? <Notice tone="error">{patch.error.message}</Notice> : null}
        {data.fileUrl ? (
          <a href={data.fileUrl} target="_blank" rel="noreferrer" className="block text-sm font-semibold text-olive underline underline-offset-4">
            Άνοιγμα αρχείου παραστατικού
          </a>
        ) : null}
      </Sheet>
      <Button
        variant="danger"
        className="w-full"
        busy={remove.isPending}
        onClick={() => {
          if (confirm("Διαγραφή του παραστατικού; Δεν αναιρείται.")) remove.mutate();
        }}
      >
        Διαγραφή παραστατικού
      </Button>
    </main>
  );
}
