"use client";
import Link from "next/link";
import { useParams } from "next/navigation";
import { Fragment, useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { SendHorizontal, Trash2 } from "lucide-react";
import { clsx } from "clsx";
import { api } from "@/lib/client/api";
import { qk } from "@/lib/client/keys";
import { useMe } from "@/lib/client/hooks";
import { Button, Notice } from "@/components/ui";

interface Citation {
  ref: string;
  documentId: string;
  label: string;
}
interface Msg {
  id?: string;
  role: "user" | "assistant";
  content: string;
  citations?: Citation[];
  ungrounded?: string[];
}

const SUGGESTIONS = ["Πόσο ΦΠΑ θα πληρώσω αυτή την περίοδο;", "Ποια είναι τα μεγαλύτερα έξοδά μου φέτος;", "Ποιοι πελάτες μου χρωστάνε;", "Θα μου φτάσουν τα χρήματα τους επόμενους δύο μήνες;"];

/** Renders [Δn] references as links to the cited documents; unknown references were already removed. */
function Content({ text, citations, businessId }: { text: string; citations: Citation[]; businessId: string }) {
  const parts = text.split(/(\[Δ\d{1,4}\])/g);
  return (
    <p className="whitespace-pre-wrap">
      {parts.map((p, i) => {
        const m = p.match(/^\[(Δ\d{1,4})\]$/);
        const c = m ? citations.find((x) => x.ref === m[1]) : null;
        if (!c) return <Fragment key={i}>{p}</Fragment>;
        return (
          <Link key={i} href={`/app/b/${businessId}/transactions/${c.documentId}`} title={c.label} className="mx-0.5 inline-flex rounded-md bg-olive-wash px-1.5 text-[13px] font-semibold text-olive-deep">
            {c.ref}
          </Link>
        );
      })}
    </p>
  );
}

export default function AssistantPage() {
  const { businessId } = useParams<{ businessId: string }>();
  const client = useQueryClient();
  const { data: me } = useMe();
  const [input, setInput] = useState("");
  const endRef = useRef<HTMLDivElement>(null);
  const { data: history } = useQuery({
    queryKey: qk.assistant(businessId),
    queryFn: () => api<{ messages: Msg[] }>(`/api/businesses/${businessId}/assistant`).then((r) => r.messages),
  });
  const [pending, setPending] = useState<Msg[]>([]);
  const send = useMutation({
    mutationFn: (message: string) => api<{ reply: Msg }>(`/api/businesses/${businessId}/assistant`, { method: "POST", json: { message } }),
    onMutate: (message) => setPending([{ role: "user", content: message }]),
    onSuccess: ({ reply }, message) => {
      client.setQueryData<Msg[]>(qk.assistant(businessId), (old) => [...(old ?? []), { role: "user", content: message }, reply]);
      setPending([]);
    },
    onError: () => setPending([]),
  });
  const clear = useMutation({
    mutationFn: () => api(`/api/businesses/${businessId}/assistant`, { method: "DELETE" }),
    onSuccess: () => client.setQueryData(qk.assistant(businessId), []),
  });
  const messages = [...(history ?? []), ...pending];
  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages.length]);

  const submit = (text: string) => {
    const t = text.trim();
    if (!t || send.isPending) return;
    setInput("");
    send.mutate(t);
  };

  const aiReady = me ? me.ai.sharedAvailable || !!me.ai.ownKeyProvider : true;

  return (
    <main className="flex min-h-[calc(100dvh-9rem)] flex-col px-4 pt-2">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold">Βοηθός</h1>
        {messages.length ? (
          <Button size="sm" variant="ghost" onClick={() => clear.mutate()} aria-label="Διαγραφή συνομιλίας">
            <Trash2 className="size-4" aria-hidden />
          </Button>
        ) : null}
      </div>
      <p className="text-sm text-ink-soft">Ρωτά μόνο για αυτή την επιχείρηση. Τα ποσά υπολογίζονται από την εφαρμογή, όχι από το AI.</p>

      {!aiReady ? (
        <div className="mt-3">
          <Notice tone="warn">
            Ο βοηθός δεν έχει ρυθμιστεί. Πρόσθεσε δωρεάν κλειδί Gemini στις <Link className="font-semibold underline" href={`/app/b/${businessId}/settings#ai`}>Ρυθμίσεις</Link>.
          </Notice>
        </div>
      ) : null}

      <div className="mt-4 flex-1 space-y-3" aria-live="polite">
        {messages.length === 0 ? (
          <div className="grid gap-2">
            {SUGGESTIONS.map((s) => (
              <button key={s} type="button" onClick={() => submit(s)} className="rounded-xl bg-sheet px-4 py-3 text-left text-[15px] hover:bg-olive-wash">
                {s}
              </button>
            ))}
          </div>
        ) : null}
        {messages.map((m, i) => (
          <div key={m.id ?? i} className={clsx("max-w-[88%] rounded-2xl px-4 py-2.5 text-[15px] leading-relaxed", m.role === "user" ? "ml-auto bg-ink text-white" : "bg-sheet")}>
            {m.role === "assistant" ? <Content text={m.content} citations={m.citations ?? []} businessId={businessId} /> : <p className="whitespace-pre-wrap">{m.content}</p>}
            {m.ungrounded?.length ? (
              <p className="mt-2 rounded-lg bg-coin-wash px-2 py-1 text-xs text-[#7a5410]">
                Τα ποσά {m.ungrounded.join(", ")} δεν βγήκαν από τους υπολογισμούς της εφαρμογής. Μην βασιστείς σε αυτά.
              </p>
            ) : null}
          </div>
        ))}
        {send.isPending ? <div className="w-24 animate-pulse rounded-2xl bg-sheet px-4 py-3 text-ink-faint">…</div> : null}
        {send.error ? <Notice tone="error">{send.error.message}</Notice> : null}
        <div ref={endRef} />
      </div>

      <form
        className="sticky bottom-20 mt-3 flex gap-2 bg-paper py-2"
        onSubmit={(e) => {
          e.preventDefault();
          submit(input);
        }}
      >
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          maxLength={2000}
          placeholder="Ρώτα για κέρδη, ΦΠΑ, πελάτες…"
          aria-label="Ερώτηση"
          className="h-12 flex-1 rounded-2xl border border-line bg-sheet px-4 text-[15px] focus:border-olive focus:outline-none"
        />
        <Button type="submit" className="h-12 w-12 rounded-2xl px-0" disabled={!input.trim()} busy={send.isPending} aria-label="Αποστολή">
          {send.isPending ? null : <SendHorizontal className="size-5" aria-hidden />}
        </Button>
      </form>
    </main>
  );
}
