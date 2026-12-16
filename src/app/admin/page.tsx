"use client";
import { useState } from "react";
import Link from "next/link";
import { QueryClient, QueryClientProvider, useMutation, useQuery } from "@tanstack/react-query";
import { api } from "@/lib/client/api";
import { date } from "@/lib/client/format";
import { Button, Field, Input, Notice, Sheet } from "@/components/ui";

interface Code {
  code: string;
  note: string | null;
  max_uses: number;
  uses: number;
  expires_at: string | null;
  revoked: boolean;
}

const client = new QueryClient();

export default function AdminPage() {
  return (
    <QueryClientProvider client={client}>
      <Admin />
    </QueryClientProvider>
  );
}

function Admin() {
  const { data, error, refetch } = useQuery({ queryKey: ["admin"], queryFn: () => api<{ codes: Code[]; inviteRequired: boolean; userCount: number }>("/api/admin/invites") });
  const [note, setNote] = useState("");
  const [uses, setUses] = useState("1");
  const create = useMutation({
    mutationFn: () => api<{ code: string }>("/api/admin/invites", { method: "POST", json: { note: note || undefined, maxUses: Number(uses) || 1, expiresInDays: 30 } }),
    onSuccess: () => {
      setNote("");
      refetch();
    },
  });
  const patch = useMutation({ mutationFn: (body: object) => api("/api/admin/invites", { method: "PATCH", json: body }), onSuccess: () => refetch() });

  return (
    <main className="mx-auto max-w-lg space-y-3 px-4 py-8">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold">Προσκλήσεις</h1>
        <Link href="/app" className="text-sm font-semibold text-olive">Στην εφαρμογή</Link>
      </div>
      {error ? <Notice tone="error">{error.message}</Notice> : null}
      {data ? (
        <>
          <Sheet className="space-y-3">
            <p className="text-sm text-ink-soft">Χρήστες με πρόσβαση: <strong className="num text-ink">{data.userCount}</strong></p>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={data.inviteRequired} onChange={(e) => patch.mutate({ inviteRequired: e.target.checked })} className="size-4 accent-olive" />
              Χρειάζεται κωδικός πρόσκλησης για νέους χρήστες
            </label>
          </Sheet>
          <Sheet className="space-y-3">
            <h2 className="font-semibold">Νέος κωδικός</h2>
            <div className="grid grid-cols-[1fr_6rem] gap-2">
              <Field label="Για ποιον (σημείωση)"><Input value={note} onChange={(e) => setNote(e.target.value)} /></Field>
              <Field label="Χρήσεις"><Input value={uses} onChange={(e) => setUses(e.target.value)} inputMode="numeric" /></Field>
            </div>
            <Button busy={create.isPending} onClick={() => create.mutate()}>Δημιουργία κωδικού</Button>
            {create.data ? (
              <Notice tone="ok">
                Νέος κωδικός: <strong className="num select-all">{create.data.code}</strong>. Στείλε τον μαζί με τη διεύθυνση της εφαρμογής. Λήγει σε 30 ημέρες.
              </Notice>
            ) : null}
          </Sheet>
          <Sheet>
            <ul className="divide-y divide-line text-sm">
              {data.codes.map((c) => (
                <li key={c.code} className="flex items-center justify-between gap-3 py-2.5">
                  <span>
                    <span className="num block font-semibold">{c.code}</span>
                    <span className="block text-xs text-ink-faint">
                      {c.note ? `${c.note}, ` : ""}
                      {c.uses}/{c.max_uses} χρήσεις{c.expires_at ? `, λήγει ${date(c.expires_at.slice(0, 10))}` : ""}
                      {c.revoked ? ", ανακλήθηκε" : ""}
                    </span>
                  </span>
                  {!c.revoked ? <Button size="sm" variant="ghost" onClick={() => patch.mutate({ code: c.code, revoked: true })}>Ανάκληση</Button> : null}
                </li>
              ))}
            </ul>
          </Sheet>
        </>
      ) : null}
    </main>
  );
}
