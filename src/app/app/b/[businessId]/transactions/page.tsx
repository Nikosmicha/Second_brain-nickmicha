"use client";
import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { clsx } from "clsx";
import { Camera, FileSpreadsheet, PenLine, Plus, RefreshCw, Search } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCategories, useDocuments } from "@/lib/client/hooks";
import { api } from "@/lib/client/api";
import { qk } from "@/lib/client/keys";
import { shortDate } from "@/lib/client/format";
import type { Category, DocumentRow } from "@/lib/client/types";
import { BottomSheet, Button, EmptyState, Input, Money, Notice, Select, Sheet, Skeleton } from "@/components/ui";

const TABS = [
  { key: "all", label: "Όλα" },
  { key: "income", label: "Έσοδα" },
  { key: "expense", label: "Έξοδα" },
  { key: "review", label: "Προς έλεγχο" },
  { key: "bank", label: "Τράπεζα" },
] as const;

export default function TransactionsPage() {
  return (
    <Suspense>
      <Transactions />
    </Suspense>
  );
}

function Transactions() {
  const { businessId } = useParams<{ businessId: string }>();
  const search = useSearchParams();
  const router = useRouter();
  const tab = (search.get("tab") as (typeof TABS)[number]["key"]) ?? "all";
  const [q, setQ] = useState("");
  const [addOpen, setAddOpen] = useState(false);
  const setTab = (t: string) => router.replace(`/app/b/${businessId}/transactions?tab=${t}`, { scroll: false });

  return (
    <main className="px-4 pt-2">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold">Κινήσεις</h1>
        <Button size="sm" onClick={() => setAddOpen(true)}>
          <Plus className="size-4" aria-hidden /> Προσθήκη
        </Button>
      </div>
      <div className="-mx-4 mt-3 overflow-x-auto px-4" role="tablist" aria-label="Φίλτρο">
        <div className="flex gap-1.5">
          {TABS.map((t) => (
            <button
              key={t.key}
              role="tab"
              aria-selected={tab === t.key}
              onClick={() => setTab(t.key)}
              className={clsx("h-9 shrink-0 rounded-full px-3.5 text-sm font-medium", tab === t.key ? "bg-ink text-white" : "bg-sheet text-ink-soft")}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>
      {tab !== "review" && tab !== "bank" ? (
        <div className="relative mt-3">
          <Search className="pointer-events-none absolute left-3 top-3 size-5 text-ink-faint" aria-hidden />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Αναζήτηση πελάτη, προμηθευτή, αριθμού" className="pl-10" aria-label="Αναζήτηση" />
        </div>
      ) : null}
      <div className="mt-3">
        {tab === "review" ? <ReviewQueue businessId={businessId} /> : tab === "bank" ? <BankList businessId={businessId} /> : <DocList businessId={businessId} direction={tab === "all" ? undefined : tab} q={q} />}
      </div>
      <AddSheet open={addOpen} onClose={() => setAddOpen(false)} businessId={businessId} />
    </main>
  );
}

function DocList({ businessId, direction, q }: { businessId: string; direction?: string; q: string }) {
  const { data, isLoading, error } = useDocuments(businessId, { direction, q: q.trim() || undefined, limit: 100 });
  const { data: cats } = useCategories(businessId);
  if (error) return <Notice tone="error">{error.message}</Notice>;
  if (isLoading || !data) return <ListSkeleton />;
  if (data.documents.length === 0)
    return <EmptyState title={q ? "Κανένα αποτέλεσμα" : "Δεν υπάρχουν ακόμα παραστατικά"} body={q ? "Δοκίμασε άλλη λέξη." : "Βγάλε φωτογραφία μια απόδειξη, πρόσθεσε ένα τιμολόγιο ή σύνδεσε το myDATA."} />;
  const catName = (id: string | null) => cats?.find((c) => c.id === id)?.name;
  return (
    <ul className="space-y-1">
      {data.documents.map((d, i) => {
        const month = d.issue_date.slice(0, 7);
        const header = i === 0 || data.documents[i - 1].issue_date.slice(0, 7) !== month ? month : null;
        return (
          <li key={d.id}>
            {header ? <p className="px-1 pb-1 pt-3 text-xs font-semibold text-ink-faint">{monthTitle(header)}</p> : null}
            <Link href={`/app/b/${businessId}/transactions/${d.id}`} className="flex items-center gap-3 rounded-xl bg-sheet px-3 py-3">
              <span className={clsx("size-2 shrink-0 rounded-full", d.direction === "income" ? "bg-olive" : "bg-ink-faint")} aria-hidden />
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium">{d.counterparty_name ?? d.description ?? "Χωρίς αντισυμβαλλόμενο"}</span>
                <span className="block truncate text-xs text-ink-faint">
                  {shortDate(d.issue_date)}
                  {d.status === "needs_review" ? <span className="ml-1.5 font-semibold text-coin">χωρίς κατηγορία</span> : catName(d.category_id) ? `, ${catName(d.category_id)}` : ""}
                  {!d.paid ? <span className="ml-1.5 text-brick">ανεξόφλητο</span> : null}
                </span>
              </span>
              <Money cents={d.direction === "income" ? d.total_cents : -d.total_cents} signed className="font-semibold" />
            </Link>
          </li>
        );
      })}
      {data.total > data.documents.length ? <li className="py-3 text-center text-xs text-ink-faint">Εμφανίζονται τα {data.documents.length} πιο πρόσφατα από {data.total}.</li> : null}
    </ul>
  );
}

const MONTHS = ["Ιανουάριος", "Φεβρουάριος", "Μάρτιος", "Απρίλιος", "Μάιος", "Ιούνιος", "Ιούλιος", "Αύγουστος", "Σεπτέμβριος", "Οκτώβριος", "Νοέμβριος", "Δεκέμβριος"];
const monthTitle = (ym: string) => `${MONTHS[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}`;

interface ReviewData {
  documents: Array<DocumentRow & { suggestedCategoryId: string | null }>;
  transactions: Array<{
    id: string;
    booked_on: string;
    amount_cents: number;
    description: string;
    counterparty: string | null;
    suggestion: { documentId: string | null; documentLabel: string | null; taxKind: "vat" | "social_security" | "income_tax" | null; periodKey: string | null };
  }>;
  categories: Category[];
}

const TAX_LABEL = { vat: "ΦΠΑ", social_security: "Εισφορές ΕΦΚΑ", income_tax: "Φόρος εισοδήματος" } as const;

function ReviewQueue({ businessId }: { businessId: string }) {
  const client = useQueryClient();
  const { data, isLoading, error } = useQuery({ queryKey: qk.review(businessId), queryFn: () => api<ReviewData>(`/api/businesses/${businessId}/review`) });
  const resolve = useMutation({
    mutationFn: (body: Record<string, unknown>) => api<{ applied?: number }>(`/api/businesses/${businessId}/review`, { method: "POST", json: body }),
    onSuccess: () => client.invalidateQueries({ queryKey: qk.business(businessId) }),
  });
  if (error) return <Notice tone="error">{error.message}</Notice>;
  if (isLoading || !data) return <ListSkeleton />;
  if (!data.documents.length && !data.transactions.length)
    return <EmptyState title="Όλα ελεγμένα" body="Ό,τι νέο έρθει από myDATA, τράπεζα ή φωτογραφία χωρίς γνωστή κατηγορία θα εμφανιστεί εδώ." />;

  return (
    <div className="space-y-3">
      {resolve.error ? <Notice tone="error">{resolve.error.message}</Notice> : null}
      {resolve.data?.applied ? <Notice tone="ok">Ο κανόνας εφαρμόστηκε και σε {resolve.data.applied} ακόμα παραστατικά.</Notice> : null}
      {data.documents.map((d) => (
        <DocReviewCard key={d.id} doc={d} categories={data.categories.filter((c) => c.direction === d.direction)} busy={resolve.isPending} onResolve={(b) => resolve.mutate(b)} />
      ))}
      {data.transactions.map((t) => (
        <Sheet key={t.id}>
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="text-xs text-ink-faint">Κίνηση τράπεζας, {shortDate(t.booked_on)}</p>
              <p className="mt-0.5 break-words font-medium">{t.description || "Χωρίς περιγραφή"}</p>
            </div>
            <Money cents={t.amount_cents} signed className="font-semibold" />
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            {t.suggestion.documentId ? (
              <Button size="sm" busy={resolve.isPending} onClick={() => resolve.mutate({ kind: "transaction", action: "match", id: t.id, documentId: t.suggestion.documentId })}>
                Είναι η πληρωμή του {t.suggestion.documentLabel}
              </Button>
            ) : null}
            {t.suggestion.taxKind && t.amount_cents < 0 && t.suggestion.periodKey ? (
              <Button
                size="sm"
                busy={resolve.isPending}
                onClick={() => resolve.mutate({ kind: "transaction", action: "tax", id: t.id, taxKind: t.suggestion.taxKind, periodKey: t.suggestion.periodKey })}
              >
                Πληρωμή {TAX_LABEL[t.suggestion.taxKind]} ({t.suggestion.periodKey})
              </Button>
            ) : null}
            <TxCategorize categories={data.categories.filter((c) => c.direction === (t.amount_cents > 0 ? "income" : "expense"))} onPick={(categoryId, remember) => resolve.mutate({ kind: "transaction", action: "categorize_tx", id: t.id, categoryId, rememberText: remember ? t.description.split(" ").slice(0, 3).join(" ") : undefined })} />
            <Button size="sm" variant="ghost" onClick={() => resolve.mutate({ kind: "transaction", action: "ignore_tx", id: t.id })}>
              Μεταφορά, αγνόησέ την
            </Button>
          </div>
        </Sheet>
      ))}
    </div>
  );
}

function DocReviewCard({
  doc,
  categories,
  busy,
  onResolve,
}: {
  doc: DocumentRow & { suggestedCategoryId: string | null };
  categories: Category[];
  busy: boolean;
  onResolve: (b: Record<string, unknown>) => void;
}) {
  const [categoryId, setCategoryId] = useState(doc.suggestedCategoryId ?? "");
  const [remember, setRemember] = useState(!!doc.counterparty_afm);
  return (
    <Sheet>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs text-ink-faint">
            {doc.direction === "income" ? "Έσοδο" : "Έξοδο"}, {shortDate(doc.issue_date)}
            {doc.source === "mydata" ? ", από myDATA" : doc.source === "ocr" ? ", από φωτογραφία" : ""}
          </p>
          <p className="mt-0.5 truncate font-medium">{doc.counterparty_name ?? "Άγνωστος αντισυμβαλλόμενος"}</p>
          {doc.description ? <p className="truncate text-sm text-ink-soft">{doc.description}</p> : null}
        </div>
        <Money cents={doc.direction === "income" ? doc.total_cents : -doc.total_cents} signed className="font-semibold" />
      </div>
      <div className="mt-3 flex gap-2">
        <Select value={categoryId} onChange={(e) => setCategoryId(e.target.value)} aria-label="Κατηγορία" className="flex-1">
          <option value="">Διάλεξε κατηγορία</option>
          {categories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
              {c.id === doc.suggestedCategoryId ? " (πρόταση)" : ""}
            </option>
          ))}
        </Select>
        <Button busy={busy} disabled={!categoryId} onClick={() => onResolve({ kind: "document", action: "categorize", id: doc.id, categoryId, remember })}>
          Επιβεβαίωση
        </Button>
      </div>
      <div className="mt-2 flex items-center justify-between">
        {doc.counterparty_afm ? (
          <label className="flex items-center gap-2 text-sm text-ink-soft">
            <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} className="size-4 accent-olive" />
            Πάντα έτσι για ΑΦΜ {doc.counterparty_afm}
          </label>
        ) : (
          <span />
        )}
        <button type="button" className="text-sm text-ink-faint underline" onClick={() => onResolve({ kind: "document", action: "ignore", id: doc.id })}>
          Αγνόηση
        </button>
      </div>
    </Sheet>
  );
}

function TxCategorize({ categories, onPick }: { categories: Category[]; onPick: (id: string, remember: boolean) => void }) {
  const [open, setOpen] = useState(false);
  const [id, setId] = useState("");
  const [remember, setRemember] = useState(true);
  return (
    <>
      <Button size="sm" variant="secondary" onClick={() => setOpen(true)}>
        Κατηγορία
      </Button>
      <BottomSheet open={open} onClose={() => setOpen(false)} title="Κατηγορία κίνησης">
        <Select value={id} onChange={(e) => setId(e.target.value)} aria-label="Κατηγορία">
          <option value="">Διάλεξε κατηγορία</option>
          {categories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </Select>
        <label className="mt-3 flex items-center gap-2 text-sm text-ink-soft">
          <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} className="size-4 accent-olive" />
          Εφάρμοσέ το σε όμοιες κινήσεις στο μέλλον
        </label>
        <Button
          className="mt-4 w-full"
          disabled={!id}
          onClick={() => {
            onPick(id, remember);
            setOpen(false);
          }}
        >
          Αποθήκευση
        </Button>
      </BottomSheet>
    </>
  );
}

interface BankData {
  accounts: Array<{ id: string; name: string; iban_last4: string | null }>;
  transactions: Array<{ id: string; booked_on: string; amount_cents: number; description: string; status: string; matched_document_id: string | null; tax_kind: string | null }>;
}

function BankList({ businessId }: { businessId: string }) {
  const { data, isLoading, error } = useQuery({ queryKey: qk.bank(businessId), queryFn: () => api<BankData>(`/api/businesses/${businessId}/bank`) });
  if (error) return <Notice tone="error">{error.message}</Notice>;
  if (isLoading || !data) return <ListSkeleton />;
  if (!data.accounts.length)
    return (
      <EmptyState
        title="Δεν υπάρχει λογαριασμός"
        body="Κατέβασε τις κινήσεις από το e-banking σε CSV ή Excel και ανέβασέ τες εδώ."
        action={
          <Link href={`/app/b/${businessId}/transactions/import`} className="font-semibold text-olive">
            Εισαγωγή κινήσεων
          </Link>
        }
      />
    );
  return (
    <ul className="space-y-1">
      {data.transactions.map((t) => (
        <li key={t.id} className="flex items-center gap-3 rounded-xl bg-sheet px-3 py-3">
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-medium">{t.description || "Χωρίς περιγραφή"}</span>
            <span className="block text-xs text-ink-faint">
              {shortDate(t.booked_on)}
              {t.matched_document_id ? ", αντιστοιχίστηκε σε παραστατικό" : t.tax_kind ? `, πληρωμή ${TAX_LABEL[t.tax_kind as keyof typeof TAX_LABEL]}` : t.status === "needs_review" ? ", προς έλεγχο" : ""}
            </span>
          </span>
          <Money cents={t.amount_cents} signed className="font-semibold" />
        </li>
      ))}
    </ul>
  );
}

function AddSheet({ open, onClose, businessId }: { open: boolean; onClose: () => void; businessId: string }) {
  const router = useRouter();
  const client = useQueryClient();
  const { data: mydata } = useQuery({ queryKey: qk.mydata(businessId), queryFn: () => api<{ connected: boolean }>(`/api/businesses/${businessId}/mydata`), enabled: open });
  const sync = useMutation({
    mutationFn: () => api<{ imported: number }>(`/api/businesses/${businessId}/mydata/sync`, { method: "POST" }),
    onSuccess: () => client.invalidateQueries({ queryKey: qk.business(businessId) }),
  });
  const go = (href: string) => {
    onClose();
    router.push(href);
  };
  const item = "flex w-full items-center gap-3 rounded-xl px-2 py-3 text-left hover:bg-olive-wash";
  return (
    <BottomSheet open={open} onClose={onClose} title="Προσθήκη">
      <div className="grid gap-1">
        <button type="button" className={item} onClick={() => go(`/app/b/${businessId}/transactions/new?mode=photo`)}>
          <Camera className="size-5 text-olive" aria-hidden />
          <span>
            <span className="block font-medium">Φωτογραφία ή PDF παραστατικού</span>
            <span className="block text-xs text-ink-faint">Το AI διαβάζει τα στοιχεία, εσύ επιβεβαιώνεις</span>
          </span>
        </button>
        <button type="button" className={item} onClick={() => go(`/app/b/${businessId}/transactions/new`)}>
          <PenLine className="size-5 text-olive" aria-hidden />
          <span className="font-medium">Χειροκίνητη καταχώριση</span>
        </button>
        <button type="button" className={item} onClick={() => go(`/app/b/${businessId}/transactions/import`)}>
          <FileSpreadsheet className="size-5 text-olive" aria-hidden />
          <span>
            <span className="block font-medium">Κινήσεις τράπεζας (CSV/Excel)</span>
            <span className="block text-xs text-ink-faint">Από το e-banking οποιασδήποτε ελληνικής τράπεζας</span>
          </span>
        </button>
        {mydata?.connected ? (
          <button type="button" className={item} onClick={() => sync.mutate()} disabled={sync.isPending}>
            <RefreshCw className={clsx("size-5 text-olive", sync.isPending && "animate-spin")} aria-hidden />
            <span className="font-medium">{sync.isPending ? "Συγχρονισμός…" : "Συγχρονισμός με myDATA"}</span>
          </button>
        ) : (
          <button type="button" className={item} onClick={() => go(`/app/b/${businessId}/settings#mydata`)}>
            <RefreshCw className="size-5 text-olive" aria-hidden />
            <span className="font-medium">Σύνδεση με myDATA</span>
          </button>
        )}
        {sync.data ? <Notice tone="ok">Ήρθαν {sync.data.imported} νέα παραστατικά από το myDATA.</Notice> : null}
        {sync.error ? <Notice tone="error">{sync.error.message}</Notice> : null}
      </div>
    </BottomSheet>
  );
}

function ListSkeleton() {
  return (
    <div className="space-y-1.5" aria-busy="true">
      {Array.from({ length: 6 }).map((_, i) => (
        <Skeleton key={i} className="h-16" />
      ))}
    </div>
  );
}
