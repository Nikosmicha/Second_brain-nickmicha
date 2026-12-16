"use client";
import { useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Papa from "papaparse";
import { api } from "@/lib/client/api";
import { qk } from "@/lib/client/keys";
import { parseStatement, type StatementRow } from "@/lib/bank/statement";
import { parseAmount } from "@/lib/finance/money";
import { shortDate } from "@/lib/client/format";
import { Button, Field, Input, Money, Notice, Select, Sheet } from "@/components/ui";

async function readRows(file: File): Promise<unknown[][]> {
  if (/\.(xlsx|xls)$/i.test(file.name)) {
    const { readSheet } = await import("read-excel-file/browser");
    return (await readSheet(file)) as unknown[][];
  }
  const buf = await file.arrayBuffer();
  // Greek banks still export in Windows-1253 sometimes; fall back when UTF-8 has replacement chars.
  let text = new TextDecoder("utf-8").decode(buf);
  if (text.includes("�")) text = new TextDecoder("windows-1253").decode(buf);
  const parsed = Papa.parse<string[]>(text.replace(/^﻿/, ""), { skipEmptyLines: true, delimiter: "" });
  return parsed.data;
}

export default function ImportPage() {
  const { businessId } = useParams<{ businessId: string }>();
  const router = useRouter();
  const client = useQueryClient();
  const { data: bank } = useQuery({
    queryKey: qk.bank(businessId),
    queryFn: () => api<{ accounts: Array<{ id: string; name: string }> }>(`/api/businesses/${businessId}/bank`),
  });
  const [rows, setRows] = useState<StatementRow[] | null>(null);
  const [skipped, setSkipped] = useState(0);
  const [parseError, setParseError] = useState<string | null>(null);
  const [accountId, setAccountId] = useState<string>("new");
  const [name, setName] = useState("Τρεχούμενος");
  const [ibanLast4, setIbanLast4] = useState("");
  const [opening, setOpening] = useState("0,00");

  const firstDate = rows?.reduce((m, r) => (r.bookedOn < m ? r.bookedOn : m), "9999-12-31");
  const openingDate = firstDate ? new Date(Date.parse(firstDate) - 86_400_000).toISOString().slice(0, 10) : null;

  const upload = useMutation({
    mutationFn: () =>
      api<{ inserted: number; duplicates: number; matched: number; needsReview: number }>(`/api/businesses/${businessId}/bank`, {
        method: "POST",
        json: {
          account:
            accountId === "new"
              ? { name, ibanLast4: ibanLast4 || undefined, openingBalanceCents: parseAmount(opening) ?? 0, openingDate }
              : { id: accountId },
          rows,
        },
      }),
    onSuccess: () => client.invalidateQueries({ queryKey: qk.business(businessId) }),
  });

  const hasAccounts = (bank?.accounts.length ?? 0) > 0;

  return (
    <main className="space-y-3 px-4 pt-2">
      <h1 className="text-2xl font-bold">Κινήσεις τράπεζας</h1>
      <Sheet>
        <p className="text-sm text-ink-soft">
          Από το e-banking κατέβασε τις κινήσεις του λογαριασμού σε CSV ή Excel και διάλεξε το αρχείο. Αναγνωρίζονται οι στήλες ημερομηνίας, περιγραφής και ποσού (ή χρέωσης/πίστωσης). Αν ανεβάσεις το ίδιο αρχείο δύο φορές, οι διπλές κινήσεις παραλείπονται.
        </p>
        <input
          type="file"
          accept=".csv,.txt,.xlsx,.xls,text/csv"
          className="mt-3 block w-full text-sm file:mr-3 file:h-10 file:rounded-xl file:border-0 file:bg-olive file:px-4 file:font-semibold file:text-white"
          onChange={async (e) => {
            const f = e.target.files?.[0];
            setParseError(null);
            setRows(null);
            upload.reset();
            if (!f) return;
            try {
              const parsed = parseStatement(await readRows(f));
              setRows(parsed.rows);
              setSkipped(parsed.skipped);
            } catch (err) {
              setParseError(err instanceof Error ? err.message : "Το αρχείο δεν διαβάστηκε.");
            }
          }}
        />
        {parseError ? <div className="mt-3"><Notice tone="error">{parseError}</Notice></div> : null}
      </Sheet>

      {rows ? (
        <Sheet className="space-y-4">
          <p className="text-sm">
            Βρέθηκαν <strong className="num">{rows.length}</strong> κινήσεις
            {skipped ? `, παραλείφθηκαν ${skipped} γραμμές χωρίς ποσό ή ημερομηνία` : ""}.
          </p>
          <ul className="max-h-48 divide-y divide-line overflow-y-auto text-sm">
            {rows.slice(0, 30).map((r, i) => (
              <li key={i} className="flex justify-between gap-3 py-1.5">
                <span className="truncate text-ink-soft">
                  <span className="num mr-2 text-ink-faint">{shortDate(r.bookedOn)}</span>
                  {r.description}
                </span>
                <Money cents={r.amountCents} signed />
              </li>
            ))}
          </ul>
          <Field label="Λογαριασμός">
            <Select value={accountId} onChange={(e) => setAccountId(e.target.value)}>
              <option value="new">Νέος λογαριασμός</option>
              {hasAccounts ? bank!.accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>) : null}
            </Select>
          </Field>
          {accountId === "new" ? (
            <>
              <div className="grid grid-cols-2 gap-3">
                <Field label="Όνομα">
                  <Input value={name} onChange={(e) => setName(e.target.value)} />
                </Field>
                <Field label="Τελευταία 4 IBAN">
                  <Input value={ibanLast4} onChange={(e) => setIbanLast4(e.target.value.slice(0, 4))} maxLength={4} />
                </Field>
              </div>
              <Field label={`Υπόλοιπο στις ${openingDate ? shortDate(openingDate) : "-"} (€)`} hint="Το υπόλοιπο πριν από την πρώτη κίνηση του αρχείου. Το βρίσκεις στο e-banking.">
                <Input value={opening} onChange={(e) => setOpening(e.target.value)} inputMode="decimal" />
              </Field>
            </>
          ) : null}
          {upload.error ? <Notice tone="error">{upload.error.message}</Notice> : null}
          {upload.data ? (
            <Notice tone="ok">
              Καταχωρίστηκαν {upload.data.inserted} κινήσεις ({upload.data.duplicates} διπλές παραλείφθηκαν). {upload.data.matched} αντιστοιχίστηκαν σε τιμολόγια, {upload.data.needsReview} περιμένουν έλεγχο.
            </Notice>
          ) : null}
          {upload.data ? (
            <Button className="w-full" onClick={() => router.push(`/app/b/${businessId}/transactions?tab=review`)}>
              Στην ουρά ελέγχου
            </Button>
          ) : (
            <Button className="w-full" size="lg" busy={upload.isPending} disabled={!rows.length || (accountId === "new" && !name)} onClick={() => upload.mutate()}>
              Εισαγωγή {rows.length} κινήσεων
            </Button>
          )}
        </Sheet>
      ) : null}
    </main>
  );
}
