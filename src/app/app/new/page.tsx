"use client";
import { Suspense, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { clsx } from "clsx";
import { api } from "@/lib/client/api";
import { qk } from "@/lib/client/keys";
import { parseAmount } from "@/lib/finance/money";
import { importBackup } from "@/lib/local/store";
import { APP_NAME } from "@/lib/brand";
import { Button, Disclaimer, Field, Input, Notice, Sheet } from "@/components/ui";

const FORMS = [
  { value: "individual", label: "Ατομική / Ελεύθερος επαγγελματίας" },
  { value: "ike", label: "Ι.Κ.Ε." },
  { value: "oe", label: "Ο.Ε." },
  { value: "ee", label: "Ε.Ε." },
  { value: "ae", label: "Α.Ε." },
] as const;

type Form = (typeof FORMS)[number]["value"];

function Choice({ active, onClick, title, body }: { active: boolean; onClick: () => void; title: string; body?: string }) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={active}
      onClick={onClick}
      className={clsx("w-full rounded-xl border px-4 py-3 text-left", active ? "border-olive bg-olive-wash" : "border-line bg-sheet")}
    >
      <span className="block font-semibold">{title}</span>
      {body ? <span className="mt-0.5 block text-sm text-ink-soft">{body}</span> : null}
    </button>
  );
}

export default function NewBusinessPage() {
  return (
    <Suspense>
      <Wizard />
    </Suspense>
  );
}

function Wizard() {
  const router = useRouter();
  const first = useSearchParams().get("first") === "1";
  const client = useQueryClient();
  const [step, setStep] = useState(0);
  const [name, setName] = useState("");
  const [afm, setAfm] = useState("");
  const [form, setForm] = useState<Form>("individual");
  const [vatRegime, setVatRegime] = useState<"normal" | "exempt">("normal");
  const [vatPeriod, setVatPeriod] = useState<"monthly" | "quarterly">("quarterly");
  const [efka, setEfka] = useState("");
  const [connect, setConnect] = useState(false);
  const [userId, setUserId] = useState("");
  const [key, setKey] = useState("");

  const done = (id: string) => {
    client.invalidateQueries({ queryKey: qk.businesses() });
    router.replace(`/app/b/${id}`);
  };
  const restoreRef = useRef<HTMLInputElement>(null);
  const restore = useMutation({
    mutationFn: async (file: File) => importBackup(await file.text()),
    onSuccess: () => {
      client.clear();
      router.replace("/app");
    },
  });
  const demo = useMutation({ mutationFn: () => api<{ id: string }>("/api/businesses/demo", { method: "POST" }), onSuccess: ({ id }) => done(id) });
  const create = useMutation({
    mutationFn: () =>
      api<{ id: string }>("/api/businesses", {
        method: "POST",
        json: {
          name,
          afm,
          legalForm: form,
          vatRegime,
          vatPeriod: vatRegime === "exempt" ? "quarterly" : vatPeriod,
          socialSecurityMonthlyCents: parseAmount(efka || "0") ?? 0,
          mydata: connect ? { userId, subscriptionKey: key } : undefined,
        },
      }),
    onSuccess: ({ id }) => done(id),
  });

  const steps = ["Στοιχεία", "Νομική μορφή", "ΦΠΑ & εισφορές", "Δεδομένα"];
  const canNext = [name.trim().length > 0 && (afm === "" || /^\d{9}$/.test(afm)), true, true, !connect || (userId && key.length >= 10)][step];

  return (
    <main className="mx-auto max-w-lg px-4 pb-10 pt-[max(env(safe-area-inset-top),16px)]">
      {first ? (
        <div className="mb-5">
          <p className="text-sm font-semibold text-olive">Καλώς ήρθες στο {APP_NAME}</p>
          <h1 className="mt-1 text-[1.7rem] font-bold leading-tight">Ξεκίνα με μια επιχείρηση ή δες πρώτα πώς δουλεύει.</h1>
        </div>
      ) : (
        <h1 className="mb-5 text-2xl font-bold">Νέα επιχείρηση</h1>
      )}

      <Sheet className="mb-4">
          <p className="font-semibold">Δοκιμή με demo δεδομένα</p>
          <p className="mt-1 text-sm text-ink-soft">Ένα γραφιστικό στούντιο με 12 μήνες τιμολόγια, τράπεζα και ΦΠΑ. Τη σβήνεις με ένα κουμπί όποτε θέλεις.</p>
          {demo.error ? <div className="mt-2"><Notice tone="error">{demo.error.message}</Notice></div> : null}
          <Button className="mt-3 w-full" variant="secondary" busy={demo.isPending} onClick={() => demo.mutate()}>
            Άνοιγμα demo επιχείρησης
          </Button>
          {first ? (
            <div className="mt-3 border-t border-line pt-3">
              <button type="button" className="text-sm font-semibold text-olive underline underline-offset-4" onClick={() => restoreRef.current?.click()}>
                Έχεις αντίγραφο ασφαλείας; Επαναφορά
              </button>
              <input
                ref={restoreRef}
                type="file"
                accept="application/json,.json"
                className="sr-only"
                aria-label="Αρχείο αντιγράφου ασφαλείας"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) restore.mutate(f);
                  e.target.value = "";
                }}
              />
              {restore.error ? <div className="mt-2"><Notice tone="error">{restore.error.message}</Notice></div> : null}
            </div>
          ) : null}
        </Sheet>

      <ol className="mb-3 flex gap-1.5" aria-label="Βήματα">
        {steps.map((s, i) => (
          <li key={s} className={clsx("h-1.5 flex-1 rounded-full", i <= step ? "bg-olive" : "bg-line")} aria-current={i === step ? "step" : undefined}>
            <span className="sr-only">{`Βήμα ${i + 1}: ${s}`}</span>
          </li>
        ))}
      </ol>
      <p className="mb-3 text-sm text-ink-soft">Βήμα {step + 1} από {steps.length}: {steps[step]}</p>

      <Sheet className="space-y-4">
        {step === 0 ? (
          <>
            <Field label="Όνομα επιχείρησης"><Input value={name} onChange={(e) => setName(e.target.value)} autoFocus placeholder="π.χ. Καφέ Λήμνος" /></Field>
            <Field label="ΑΦΜ (προαιρετικό)" hint="Βοηθά να ξεχωρίζουν τα έσοδα από τα έξοδα στις φωτογραφίες." error={afm && !/^\d{9}$/.test(afm) ? "Ο ΑΦΜ έχει 9 ψηφία." : null}>
              <Input value={afm} onChange={(e) => setAfm(e.target.value.replace(/\D/g, "").slice(0, 9))} inputMode="numeric" />
            </Field>
          </>
        ) : null}
        {step === 1 ? (
          <div className="grid gap-2" role="radiogroup" aria-label="Νομική μορφή">
            {FORMS.map((f) => (
              <Choice
                key={f.value}
                active={form === f.value}
                onClick={() => {
                  setForm(f.value);
                  setVatPeriod(f.value === "ae" ? "monthly" : "quarterly");
                }}
                title={f.label}
              />
            ))}
          </div>
        ) : null}
        {step === 2 ? (
          <>
            <div className="grid gap-2" role="radiogroup" aria-label="Καθεστώς ΦΠΑ">
              <Choice active={vatRegime === "normal" && vatPeriod === "quarterly"} onClick={() => { setVatRegime("normal"); setVatPeriod("quarterly"); }} title="ΦΠΑ ανά τρίμηνο" body="Συνήθως απλογραφικά βιβλία." />
              <Choice active={vatRegime === "normal" && vatPeriod === "monthly"} onClick={() => { setVatRegime("normal"); setVatPeriod("monthly"); }} title="ΦΠΑ ανά μήνα" body="Συνήθως διπλογραφικά βιβλία." />
              <Choice active={vatRegime === "exempt"} onClick={() => setVatRegime("exempt")} title="Απαλλαγή ΦΠΑ" body="Μικρές επιχειρήσεις του ειδικού καθεστώτος." />
            </div>
            {form === "individual" ? (
              <Field label="Μηνιαίες εισφορές ΕΦΚΑ (€)" hint="Το ποσό της κατηγορίας ασφάλισης που πληρώνεις. Το αλλάζεις αργότερα.">
                <Input value={efka} onChange={(e) => setEfka(e.target.value)} inputMode="decimal" placeholder="0,00" />
              </Field>
            ) : null}
            <Disclaimer>Οι συντελεστές και οι κλίμακες μπαίνουν με ενδεικτικές τιμές του 2026 και αλλάζουν όλες από τις Ρυθμίσεις. Οι εκτιμήσεις δεν αντικαθιστούν τον λογιστή σου.</Disclaimer>
          </>
        ) : null}
        {step === 3 ? (
          <>
            <div className="grid gap-2" role="radiogroup" aria-label="Δεδομένα">
              <Choice active={!connect} onClick={() => setConnect(false)} title="Ξεκινώ χωρίς σύνδεση" body="Φωτογραφίες παραστατικών, αρχεία τράπεζας ή χειροκίνητα. Το myDATA συνδέεται και αργότερα." />
              <Choice active={connect} onClick={() => setConnect(true)} title="Σύνδεση με myDATA" body="Φέρνει αυτόματα έσοδα και έξοδα από την ΑΑΔΕ." />
            </div>
            {connect ? (
              <>
                <Field label="Όνομα χρήστη myDATA API"><Input value={userId} onChange={(e) => setUserId(e.target.value)} autoComplete="off" /></Field>
                <Field label="Subscription key" hint="Το βρίσκεις στο myDATA, «Εγγραφή στο myDATA REST API». Αποθηκεύεται κρυπτογραφημένο.">
                  <Input value={key} onChange={(e) => setKey(e.target.value)} type="password" autoComplete="off" />
                </Field>
              </>
            ) : null}
          </>
        ) : null}

        {create.error ? <Notice tone="error">{create.error.message}</Notice> : null}
        <div className="flex gap-2 pt-1">
          {step > 0 ? <Button variant="secondary" onClick={() => setStep(step - 1)}>Πίσω</Button> : null}
          {step < steps.length - 1 ? (
            <Button className="flex-1" disabled={!canNext} onClick={() => setStep(step + 1)}>Συνέχεια</Button>
          ) : (
            <Button className="flex-1" disabled={!canNext} busy={create.isPending} onClick={() => create.mutate()}>Δημιουργία επιχείρησης</Button>
          )}
        </div>
      </Sheet>
      {!first ? (
        <button type="button" onClick={() => router.back()} className="mt-4 w-full text-center text-sm text-ink-soft underline">
          Ακύρωση
        </button>
      ) : null}
    </main>
  );
}
