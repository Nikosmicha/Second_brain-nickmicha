"use client";
import { Suspense, useRef, useState } from "react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { clsx } from "clsx";
import { Camera } from "lucide-react";
import { api } from "@/lib/client/api";
import { qk } from "@/lib/client/keys";
import { useCategories } from "@/lib/client/hooks";
import { applyRate, parseAmount, formatRate } from "@/lib/finance/money";
import { todayIso } from "@/lib/finance/dates";
import type { TaxProfile } from "@/lib/finance/tax-profile";
import { Button, Field, Input, Money, Notice, Select, Sheet } from "@/components/ui";

interface Draft {
  direction: "income" | "expense";
  doc_type: string;
  series: string | null;
  number: string | null;
  issue_date: string | null;
  counterparty_afm: string | null;
  counterparty_name: string | null;
  description: string | null;
  mark: string | null;
  net_cents: number | null;
  vat_cents: number | null;
  warnings: string[];
  confident: boolean;
}

export default function NewDocumentPage() {
  return (
    <Suspense>
      <NewDocument />
    </Suspense>
  );
}

const centsToInput = (c: number | null) => (c === null ? "" : (c / 100).toFixed(2).replace(".", ","));

function NewDocument() {
  const { businessId } = useParams<{ businessId: string }>();
  const router = useRouter();
  const photoMode = useSearchParams().get("mode") === "photo";
  const client = useQueryClient();
  const { data: categories } = useCategories(businessId);
  const { data: profiles } = useQuery({
    queryKey: qk.taxProfile(businessId),
    queryFn: () => api<{ versions: TaxProfile[] }>(`/api/businesses/${businessId}/tax-profile`).then((r) => r.versions),
  });
  const settings = profiles?.at(-1)?.settings;
  const rateOptions = settings?.vat.regime === "exempt" ? [0] : (settings?.vat.rateOptionsBp ?? [2400, 1300, 600, 0]);

  const [direction, setDirection] = useState<"income" | "expense">("expense");
  const [issueDate, setIssueDate] = useState(todayIso());
  const [name, setName] = useState("");
  const [afm, setAfm] = useState("");
  const [description, setDescription] = useState("");
  const [series, setSeries] = useState("");
  const [number, setNumber] = useState("");
  const [netInput, setNetInput] = useState("");
  const [rateBp, setRateBp] = useState<number | null>(null);
  const [vatOverride, setVatOverride] = useState<string | null>(null);
  const [categoryId, setCategoryId] = useState("");
  const [paid, setPaid] = useState(true);
  const [dueDate, setDueDate] = useState("");
  const [mark, setMark] = useState<string | null>(null);
  const [filePath, setFilePath] = useState<string | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [confident, setConfident] = useState(true);
  const fileRef = useRef<HTMLInputElement>(null);

  const rate = rateBp ?? (settings?.vat.regime === "exempt" ? 0 : (settings?.vat.defaultRateBp ?? 2400));
  const netCents = parseAmount(netInput);
  const vatCents = vatOverride !== null ? parseAmount(vatOverride) : netCents === null ? null : applyRate(netCents, rate);

  const ocr = useMutation({
    mutationFn: async (file: File) => {
      const fd = new FormData();
      fd.set("file", file);
      return api<{ draft: Draft; filePath: string }>(`/api/businesses/${businessId}/ocr`, { method: "POST", body: fd });
    },
    onSuccess: ({ draft, filePath }) => {
      setFilePath(filePath);
      setDirection(draft.direction);
      if (draft.issue_date) setIssueDate(draft.issue_date);
      setName(draft.counterparty_name ?? "");
      setAfm(draft.counterparty_afm ?? "");
      setDescription(draft.description ?? "");
      setSeries(draft.series ?? "");
      setNumber(draft.number ?? "");
      setNetInput(centsToInput(draft.net_cents));
      setVatOverride(draft.vat_cents === null ? null : centsToInput(draft.vat_cents));
      setMark(draft.mark);
      setWarnings(draft.warnings);
      setConfident(draft.confident);
    },
  });

  const save = useMutation({
    mutationFn: () =>
      api<{ id: string }>(`/api/businesses/${businessId}/documents`, {
        method: "POST",
        json: {
          direction,
          issue_date: issueDate,
          counterparty_name: name || null,
          counterparty_afm: afm || null,
          description: description || null,
          series: series || null,
          number: number || null,
          net_cents: netCents,
          vat_cents: vatCents,
          vat_breakdown: netCents !== null && vatCents !== null ? [{ rateBp: rate, netCents, vatCents }] : [],
          category_id: categoryId || null,
          paid,
          due_date: !paid && dueDate ? dueDate : null,
          mark,
          file_path: filePath,
          source: filePath ? "ocr" : "manual",
          confirmed: confident,
        },
      }),
    onSuccess: () => {
      client.invalidateQueries({ queryKey: qk.business(businessId) });
      router.push(`/app/b/${businessId}/transactions`);
    },
  });

  const valid = netCents !== null && vatCents !== null && /^\d{4}-\d{2}-\d{2}$/.test(issueDate);

  return (
    <main className="space-y-3 px-4 pt-2">
      <h1 className="text-2xl font-bold">{photoMode ? "Παραστατικό από φωτογραφία" : "Νέο παραστατικό"}</h1>

      {photoMode ? (
        <Sheet>
          <input
            ref={fileRef}
            type="file"
            accept="image/jpeg,image/png,image/webp,application/pdf"
            capture="environment"
            className="sr-only"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) ocr.mutate(f);
            }}
          />
          <Button className="w-full" size="lg" busy={ocr.isPending} onClick={() => fileRef.current?.click()}>
            <Camera className="size-5" aria-hidden /> {filePath ? "Άλλη φωτογραφία" : "Τράβηξε ή διάλεξε αρχείο"}
          </Button>
          <p className="mt-2 text-xs text-ink-faint">
            Η εικόνα αποθηκεύεται ιδιωτικά στην επιχείρηση και στέλνεται στον πάροχο AI μόνο για να διαβαστεί. Τα ποσά ελέγχονται αυτόματα πριν τα δεις.
          </p>
          {ocr.error ? <div className="mt-3"><Notice tone="error">{ocr.error.message}</Notice></div> : null}
          {filePath && warnings.length ? (
            <div className="mt-3">
              <Notice tone="warn">
                <ul className="list-disc space-y-0.5 pl-4">
                  {warnings.map((w) => (
                    <li key={w}>{w}</li>
                  ))}
                </ul>
              </Notice>
            </div>
          ) : filePath ? (
            <div className="mt-3"><Notice tone="ok">Τα ποσά συμφωνούν μεταξύ τους. Έλεγξε και αποθήκευσε.</Notice></div>
          ) : null}
        </Sheet>
      ) : null}

      <Sheet className="space-y-4">
        <div className="grid grid-cols-2 gap-1 rounded-xl bg-paper p-1" role="radiogroup" aria-label="Είδος">
          {(["expense", "income"] as const).map((d) => (
            <button
              key={d}
              type="button"
              role="radio"
              aria-checked={direction === d}
              onClick={() => setDirection(d)}
              className={clsx("h-10 rounded-lg text-sm font-semibold", direction === d ? "bg-sheet text-ink shadow-sm" : "text-ink-faint")}
            >
              {d === "expense" ? "Έξοδο" : "Έσοδο"}
            </button>
          ))}
        </div>
        <Field label={direction === "income" ? "Πελάτης" : "Προμηθευτής"}>
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Επωνυμία" />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="ΑΦΜ">
            <Input value={afm} onChange={(e) => setAfm(e.target.value.replace(/\s/g, ""))} inputMode="numeric" placeholder="9 ψηφία" />
          </Field>
          <Field label="Ημερομηνία">
            <Input type="date" value={issueDate} onChange={(e) => setIssueDate(e.target.value)} required />
          </Field>
          <Field label="Σειρά">
            <Input value={series} onChange={(e) => setSeries(e.target.value)} />
          </Field>
          <Field label="Αριθμός">
            <Input value={number} onChange={(e) => setNumber(e.target.value)} />
          </Field>
        </div>
        <Field label="Περιγραφή">
          <Input value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Τι αφορά" />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Καθαρό ποσό (€)">
            <Input value={netInput} onChange={(e) => setNetInput(e.target.value)} inputMode="decimal" placeholder="0,00" required />
          </Field>
          <Field label="Συντελεστής ΦΠΑ">
            <Select
              value={String(rate)}
              onChange={(e) => {
                setRateBp(Number(e.target.value));
                setVatOverride(null);
              }}
            >
              {rateOptions.map((r) => (
                <option key={r} value={r}>
                  {formatRate(r)}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <Field label="ΦΠΑ (€)" hint="Υπολογίζεται από τον συντελεστή. Άλλαξέ το μόνο αν διαφέρει στο παραστατικό.">
          <Input value={vatOverride ?? centsToInput(vatCents)} onChange={(e) => setVatOverride(e.target.value)} inputMode="decimal" />
        </Field>
        <div className="flex items-baseline justify-between rounded-xl bg-paper px-3 py-2.5">
          <span className="text-sm text-ink-soft">Σύνολο</span>
          <Money cents={(netCents ?? 0) + (vatCents ?? 0)} className="text-lg font-bold" />
        </div>
        <Field label="Κατηγορία" hint="Αν την αφήσεις κενή, θα μπει στην ουρά ελέγχου.">
          <Select value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
            <option value="">Χωρίς κατηγορία</option>
            {(categories ?? [])
              .filter((c) => c.direction === direction)
              .map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
          </Select>
        </Field>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={paid} onChange={(e) => setPaid(e.target.checked)} className="size-4 accent-olive" />
          {direction === "income" ? "Έχει εισπραχθεί" : "Έχει πληρωθεί"}
        </label>
        {!paid ? (
          <Field label="Ημερομηνία λήξης">
            <Input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
          </Field>
        ) : null}
        {save.error ? <Notice tone="error">{save.error.message}</Notice> : null}
        <Button className="w-full" size="lg" disabled={!valid} busy={save.isPending} onClick={() => save.mutate()}>
          Αποθήκευση παραστατικού
        </Button>
      </Sheet>
    </main>
  );
}
