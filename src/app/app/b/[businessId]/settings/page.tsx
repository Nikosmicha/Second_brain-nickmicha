"use client";
import { useRef, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/client/api";
import { lastBusiness, qk } from "@/lib/client/keys";
import { useBusinesses, useMe } from "@/lib/client/hooks";
import { date } from "@/lib/client/format";
import { parseAmount } from "@/lib/finance/money";
import { todayIso } from "@/lib/finance/dates";
import { exportBackup, importBackup } from "@/lib/local/store";
import { LEGAL_FORM_LABELS, type TaxProfile, type TaxProfileSettings } from "@/lib/finance/tax-profile";
import { Button, Disclaimer, Field, Input, Notice, Select, Sheet } from "@/components/ui";

const pct = (bp: number) => String(bp / 100).replace(".", ",");
const toBp = (s: string) => Math.round(Number(s.replace(",", ".").replace("%", "")) * 100);
const euros = (c: number | null) => (c === null ? "" : String(c / 100).replace(".", ","));

export default function SettingsPage() {
  const { businessId } = useParams<{ businessId: string }>();
  const { data: businesses } = useBusinesses();
  const business = businesses?.find((b) => b.id === businessId);
  if (!business) return null;
  const owner = business.role === "owner";
  return (
    <main className="space-y-3 px-4 pt-2 pb-6">
      <h1 className="text-2xl font-bold">Ρυθμίσεις</h1>
      {!owner ? <Notice>Μόνο ο ιδιοκτήτης αλλάζει τις ρυθμίσεις της επιχείρησης.</Notice> : null}
      <BusinessDetails businessId={businessId} name={business.name} afm={business.afm} legalForm={business.legal_form} disabled={!owner} />
      <TaxProfileEditor businessId={businessId} disabled={!owner} />
      <MyDataSection businessId={businessId} disabled={!owner} />
      <AiKeySection />
      <BackupSection />
      {owner ? <DangerZone businessId={businessId} isDemo={business.is_demo} name={business.name} /> : null}
    </main>
  );
}

function BusinessDetails({ businessId, name, afm, legalForm, disabled }: { businessId: string; name: string; afm: string | null; legalForm: string; disabled: boolean }) {
  const client = useQueryClient();
  const [n, setN] = useState(name);
  const [a, setA] = useState(afm ?? "");
  const save = useMutation({
    mutationFn: () => api(`/api/businesses/${businessId}`, { method: "PATCH", json: { name: n, afm: a } }),
    onSuccess: () => client.invalidateQueries({ queryKey: qk.businesses() }),
  });
  return (
    <Sheet className="space-y-3">
      <h2 className="font-semibold">Επιχείρηση</h2>
      <Field label="Επωνυμία"><Input value={n} onChange={(e) => setN(e.target.value)} disabled={disabled} /></Field>
      <Field label="ΑΦΜ" hint="Χρησιμοποιείται για να ξεχωρίζουν τα έσοδα από τα έξοδα στις φωτογραφίες παραστατικών.">
        <Input value={a} onChange={(e) => setA(e.target.value.replace(/\D/g, "").slice(0, 9))} inputMode="numeric" disabled={disabled} />
      </Field>
      <p className="text-sm text-ink-soft">Νομική μορφή: {LEGAL_FORM_LABELS[legalForm as keyof typeof LEGAL_FORM_LABELS]}</p>
      {save.error ? <Notice tone="error">{save.error.message}</Notice> : null}
      {save.isSuccess ? <Notice tone="ok">Αποθηκεύτηκε.</Notice> : null}
      {!disabled ? <Button variant="secondary" busy={save.isPending} onClick={() => save.mutate()}>Αποθήκευση</Button> : null}
    </Sheet>
  );
}

function TaxProfileEditor({ businessId, disabled }: { businessId: string; disabled: boolean }) {
  const client = useQueryClient();
  const { data: versions } = useQuery({
    queryKey: qk.taxProfile(businessId),
    queryFn: () => api<{ versions: TaxProfile[] }>(`/api/businesses/${businessId}/tax-profile`).then((r) => r.versions),
  });
  const current = versions?.at(-1);
  if (!current) return <Sheet><p className="text-sm text-ink-faint">Φόρτωση προφίλ…</p></Sheet>;
  return <TaxProfileForm key={`${current.id}-${current.validFrom}`} businessId={businessId} current={current} disabled={disabled} onSaved={() => client.invalidateQueries({ queryKey: qk.business(businessId) })} />;
}

function TaxProfileForm({ businessId, current, disabled, onSaved }: { businessId: string; current: TaxProfile; disabled: boolean; onSaved: () => void }) {
  const [s, setS] = useState<TaxProfileSettings>(current.settings);
  const [validFrom, setValidFrom] = useState<string>(current.validFrom);
  const [efka, setEfka] = useState(euros(current.settings.socialSecurityMonthlyCents));
  const save = useMutation({
    mutationFn: () =>
      api(`/api/businesses/${businessId}/tax-profile`, {
        method: "POST",
        json: { validFrom, settings: { ...s, socialSecurityMonthlyCents: parseAmount(efka || "0") ?? 0 } },
      }),
    onSuccess: onSaved,
  });
  const set = (patch: Partial<TaxProfileSettings>) => setS({ ...s, ...patch });
  const setVat = (patch: Partial<TaxProfileSettings["vat"]>) => setS({ ...s, vat: { ...s.vat, ...patch } });

  return (
    <Sheet className="space-y-4">
      <div>
        <h2 className="font-semibold">Φορολογικό προφίλ</h2>
        <p className="text-sm text-ink-soft">Όλοι οι υπολογισμοί διαβάζουν αυτές τις τιμές. Άλλαξέ τες σύμφωνα με τον λογιστή σου.</p>
      </div>
      <fieldset disabled={disabled} className="space-y-4">
        <div className="grid grid-cols-2 gap-3">
          <Field label="Καθεστώς ΦΠΑ">
            <Select value={s.vat.regime} onChange={(e) => setVat({ regime: e.target.value as "normal" | "exempt" })}>
              <option value="normal">Κανονικό</option>
              <option value="exempt">Απαλλαγή</option>
            </Select>
          </Field>
          <Field label="Δήλωση ΦΠΑ">
            <Select value={s.vat.period} onChange={(e) => setVat({ period: e.target.value as "monthly" | "quarterly" })}>
              <option value="monthly">Μηνιαία</option>
              <option value="quarterly">Τριμηνιαία</option>
            </Select>
          </Field>
        </div>
        <Field label="Συντελεστές ΦΠΑ (%)" hint="Χωρισμένοι με κόμμα. Ο πρώτος είναι ο προεπιλεγμένος.">
          <Input
            defaultValue={[s.vat.defaultRateBp, ...s.vat.rateOptionsBp.filter((r) => r !== s.vat.defaultRateBp)].map(pct).join("; ")}
            onBlur={(e) => {
              const list = e.target.value.split(/[;\s]+/).filter(Boolean).map(toBp).filter((n) => Number.isFinite(n) && n >= 0 && n <= 10000);
              if (list.length) setVat({ rateOptionsBp: [...new Set(list)], defaultRateBp: list[0] });
            }}
          />
        </Field>
        {s.incomeTax.method === "flat" ? (
          <Field label="Συντελεστής φόρου εισοδήματος (%)">
            <Input defaultValue={pct(s.incomeTax.rateBp)} inputMode="decimal" onBlur={(e) => set({ incomeTax: { method: "flat", rateBp: toBp(e.target.value) } })} />
          </Field>
        ) : (
          <div>
            <p className="mb-1.5 text-sm font-medium text-ink-soft">Κλίμακα φόρου εισοδήματος</p>
            <div className="space-y-2">
              {s.incomeTax.brackets.map((b, i) => (
                <div key={i} className="grid grid-cols-[1fr_6rem] gap-2">
                  <Input
                    aria-label={`Όριο κλίμακας ${i + 1} σε ευρώ`}
                    defaultValue={b.upToCents === null ? "" : euros(b.upToCents)}
                    placeholder="και πάνω"
                    disabled={b.upToCents === null}
                    inputMode="decimal"
                    onBlur={(e) => {
                      if (s.incomeTax.method !== "progressive") return;
                      const brackets = s.incomeTax.brackets.map((x, j) => (j === i ? { ...x, upToCents: parseAmount(e.target.value) ?? x.upToCents } : x));
                      set({ incomeTax: { method: "progressive", brackets } });
                    }}
                  />
                  <Input
                    aria-label={`Συντελεστής κλίμακας ${i + 1}`}
                    defaultValue={pct(b.rateBp)}
                    inputMode="decimal"
                    onBlur={(e) => {
                      if (s.incomeTax.method !== "progressive") return;
                      const brackets = s.incomeTax.brackets.map((x, j) => (j === i ? { ...x, rateBp: toBp(e.target.value) } : x));
                      set({ incomeTax: { method: "progressive", brackets } });
                    }}
                  />
                </div>
              ))}
            </div>
            <p className="mt-1 text-xs text-ink-faint">Αριστερά το ανώτατο όριο κάθε κλίμακας σε ευρώ, δεξιά ο συντελεστής %.</p>
          </div>
        )}
        {s.distributionTax ? (
          <div className="grid grid-cols-2 gap-3">
            <Field label="Φόρος μερισμάτων (%)">
              <Input defaultValue={pct(s.distributionTax.rateBp)} onBlur={(e) => set({ distributionTax: { ...s.distributionTax!, rateBp: toBp(e.target.value) } })} />
            </Field>
            <Field label="Διανομή κερδών (%)" hint="Πόσο από τα κέρδη θα μοιραστεί.">
              <Input defaultValue={pct(s.distributionTax.shareBp)} onBlur={(e) => set({ distributionTax: { ...s.distributionTax!, shareBp: toBp(e.target.value) } })} />
            </Field>
          </div>
        ) : null}
        <div className="grid grid-cols-2 gap-3">
          <Field label="Εισφορές ΕΦΚΑ / μήνα (€)">
            <Input value={efka} onChange={(e) => setEfka(e.target.value)} inputMode="decimal" />
          </Field>
          <Field label="Προκαταβολή φόρου (%)">
            <Input defaultValue={s.prepaymentRateBp === null ? "" : pct(s.prepaymentRateBp)} onBlur={(e) => set({ prepaymentRateBp: e.target.value ? toBp(e.target.value) : null })} />
          </Field>
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={s.socialSecurityDeductible} onChange={(e) => set({ socialSecurityDeductible: e.target.checked })} className="size-4 accent-olive" />
          Οι εισφορές μειώνουν το φορολογητέο κέρδος
        </label>
        <Field label="Ισχύει από" hint={`Νέα ημερομηνία κρατά το προηγούμενο προφίλ για τις παλιές περιόδους. Τρέχον από ${date(current.validFrom)}.`}>
          <Input type="date" value={validFrom} max={todayIso()} onChange={(e) => setValidFrom(e.target.value)} />
        </Field>
      </fieldset>
      {save.error ? <Notice tone="error">{save.error.message}</Notice> : null}
      {save.isSuccess ? <Notice tone="ok">Το προφίλ αποθηκεύτηκε και οι υπολογισμοί ενημερώθηκαν.</Notice> : null}
      {!disabled ? <Button busy={save.isPending} onClick={() => save.mutate()}>Αποθήκευση προφίλ</Button> : null}
      <Disclaimer>{s.sourceNote}</Disclaimer>
    </Sheet>
  );
}

function MyDataSection({ businessId, disabled }: { businessId: string; disabled: boolean }) {
  const client = useQueryClient();
  const { data } = useQuery({
    queryKey: qk.mydata(businessId),
    queryFn: () => api<{ connected: boolean; status: { status: string; last_sync_at: string | null; last_error: string | null; environment: string } | null }>(`/api/businesses/${businessId}/mydata`),
  });
  const [userId, setUserId] = useState("");
  const [key, setKey] = useState("");
  const refresh = () => client.invalidateQueries({ queryKey: qk.business(businessId) });
  const connect = useMutation({
    mutationFn: () => api(`/api/businesses/${businessId}/mydata`, { method: "PUT", json: { userId, subscriptionKey: key } }),
    onSuccess: () => {
      setKey("");
      refresh();
    },
  });
  const disconnect = useMutation({ mutationFn: () => api(`/api/businesses/${businessId}/mydata`, { method: "DELETE" }), onSuccess: refresh });
  const sync = useMutation({ mutationFn: () => api<{ imported: number }>(`/api/businesses/${businessId}/mydata/sync`, { method: "POST" }), onSuccess: refresh });

  return (
    <Sheet className="space-y-3" >
      <h2 id="mydata" className="scroll-mt-20 font-semibold">myDATA (ΑΑΔΕ)</h2>
      {data?.connected ? (
        <>
          <p className="text-sm text-ink-soft">
            Συνδεδεμένο{data.status?.last_sync_at ? `, τελευταίος συγχρονισμός ${date(data.status.last_sync_at.slice(0, 10))}` : ""}. Τα στοιχεία σύνδεσης μένουν μόνο σε αυτή τη συσκευή.
          </p>
          {data.status?.last_error ? <Notice tone="error">{data.status.last_error}</Notice> : null}
          {sync.data ? <Notice tone="ok">Ήρθαν {sync.data.imported} νέα παραστατικά.</Notice> : null}
          {sync.error ? <Notice tone="error">{sync.error.message}</Notice> : null}
          <div className="flex gap-2">
            <Button variant="secondary" busy={sync.isPending} onClick={() => sync.mutate()} disabled={disabled}>Συγχρονισμός τώρα</Button>
            {!disabled ? <Button variant="danger" busy={disconnect.isPending} onClick={() => disconnect.mutate()}>Αποσύνδεση</Button> : null}
          </div>
        </>
      ) : (
        <fieldset disabled={disabled} className="space-y-3">
          <p className="text-sm text-ink-soft">
            Στο myDATA της ΑΑΔΕ, με τους κωδικούς Taxisnet, κάνε «Εγγραφή στο myDATA REST API». Θα πάρεις όνομα χρήστη και κλειδί (subscription key). Το app μόνο διαβάζει παραστατικά, δεν στέλνει. Τα στοιχεία μένουν σε αυτή τη συσκευή και περνούν από τον server μόνο τη στιγμή του συγχρονισμού, χωρίς να αποθηκεύονται.
          </p>
          <Field label="Όνομα χρήστη API"><Input value={userId} onChange={(e) => setUserId(e.target.value)} autoComplete="off" /></Field>
          <Field label="Subscription key"><Input value={key} onChange={(e) => setKey(e.target.value)} type="password" autoComplete="off" /></Field>
          {connect.error ? <Notice tone="error">{connect.error.message}</Notice> : null}
          <Button busy={connect.isPending} disabled={!userId || key.length < 10} onClick={() => connect.mutate()}>Σύνδεση και έλεγχος</Button>
        </fieldset>
      )}
    </Sheet>
  );
}

function AiKeySection() {
  const client = useQueryClient();
  const { data: me } = useMe();
  const [provider, setProvider] = useState<"gemini" | "anthropic">("gemini");
  const [key, setKey] = useState("");
  const save = useMutation({
    mutationFn: () => api("/api/me/ai-key", { method: "PUT", json: { provider, apiKey: key } }),
    onSuccess: () => {
      setKey("");
      client.invalidateQueries({ queryKey: qk.me() });
    },
  });
  const remove = useMutation({ mutationFn: () => api("/api/me/ai-key", { method: "DELETE" }), onSuccess: () => client.invalidateQueries({ queryKey: qk.me() }) });
  return (
    <Sheet className="space-y-3">
      <h2 id="ai" className="scroll-mt-20 font-semibold">Κλειδί AI (για φωτογραφίες και βοηθό)</h2>
      {me?.ai.ownKeyProvider ? (
        <>
          <p className="text-sm text-ink-soft">Ενεργό κλειδί {me.ai.ownKeyProvider === "gemini" ? "Google Gemini" : "Anthropic"}. Οι κλήσεις πάνε κατευθείαν από αυτή τη συσκευή στον πάροχο.</p>
          <Button variant="danger" busy={remove.isPending} onClick={() => remove.mutate()}>Αφαίρεση κλειδιού</Button>
        </>
      ) : (
        <>
          <p className="text-sm text-ink-soft">
            Δωρεάν κλειδί Gemini βγάζεις σε ένα λεπτό από το Google AI Studio (aistudio.google.com, «Get API key»). Χωρίς κλειδί δουλεύουν όλα εκτός από την ανάγνωση φωτογραφιών και τον βοηθό. Στο δωρεάν πακέτο η Google μπορεί να χρησιμοποιεί τα δεδομένα για βελτίωση των μοντέλων της· με πληρωμένο λογαριασμό όχι.
          </p>
          <Field label="Πάροχος">
            <Select value={provider} onChange={(e) => setProvider(e.target.value as "gemini" | "anthropic")}>
              <option value="gemini">Google Gemini (δωρεάν)</option>
              <option value="anthropic">Anthropic Claude</option>
            </Select>
          </Field>
          <Field label="Κλειδί API" hint="Αποθηκεύεται μόνο σε αυτή τη συσκευή.">
            <Input value={key} onChange={(e) => setKey(e.target.value)} type="password" autoComplete="off" />
          </Field>
          {save.error ? <Notice tone="error">{save.error.message}</Notice> : null}
          <Button variant="secondary" busy={save.isPending} disabled={key.length < 20} onClick={() => save.mutate()}>Αποθήκευση κλειδιού</Button>
        </>
      )}
    </Sheet>
  );
}

function BackupSection() {
  const client = useQueryClient();
  const { data: me } = useMe();
  const [includeKeys, setIncludeKeys] = useState(false);
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const last = me?.lastBackupAt ?? null;

  async function download() {
    setBusy(true);
    try {
      const json = await exportBackup({ includeKeys });
      const blob = new Blob([json], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `tameio-backup-${todayIso()}.json`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
      setMessage({ tone: "ok", text: "Το αντίγραφο κατέβηκε. Κράτα το σε ασφαλές μέρος (π.χ. Google Drive ή email στον εαυτό σου)." });
      client.invalidateQueries({ queryKey: qk.me() });
    } finally {
      setBusy(false);
    }
  }

  async function restore(file: File) {
    setBusy(true);
    setMessage(null);
    try {
      const { businesses } = await importBackup(await file.text());
      client.clear();
      setMessage({ tone: "ok", text: `Επαναφέρθηκαν ${businesses} επιχειρήσεις.` });
    } catch (e) {
      setMessage({ tone: "error", text: e instanceof Error ? e.message : "Η επαναφορά απέτυχε." });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet className="space-y-3">
      <h2 id="backup" className="scroll-mt-20 font-semibold">Αντίγραφο ασφαλείας</h2>
      <p className="text-sm text-ink-soft">
        Όλα τα δεδομένα μένουν μόνο σε αυτή τη συσκευή. Αν σβηστούν τα δεδομένα του browser ή αλλάξεις κινητό, χάνονται, εκτός αν έχεις αντίγραφο. Κατέβαζε ένα κάθε λίγες εβδομάδες.
        {last ? ` Τελευταίο: ${date(last.slice(0, 10))}.` : " Δεν έχεις κρατήσει ακόμα αντίγραφο."}
      </p>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={includeKeys} onChange={(e) => setIncludeKeys(e.target.checked)} className="size-4 accent-olive" />
        Μαζί με τα κλειδιά myDATA και AI (κράτα τότε το αρχείο ιδιωτικό)
      </label>
      <div className="flex flex-wrap gap-2">
        <Button busy={busy} onClick={download}>Λήψη αντιγράφου</Button>
        <Button variant="secondary" disabled={busy} onClick={() => fileRef.current?.click()}>Επαναφορά από αρχείο</Button>
        <input
          ref={fileRef}
          type="file"
          accept="application/json,.json"
          className="sr-only"
          aria-label="Αρχείο αντιγράφου"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) restore(f);
            e.target.value = "";
          }}
        />
      </div>
      {message ? <Notice tone={message.tone}>{message.text}</Notice> : null}
      <p className="text-xs text-ink-faint">Οι φωτογραφίες παραστατικών δεν μπαίνουν στο αντίγραφο, μόνο τα στοιχεία τους.</p>
    </Sheet>
  );
}

function DangerZone({ businessId, isDemo, name }: { businessId: string; isDemo: boolean; name: string }) {
  const router = useRouter();
  const client = useQueryClient();
  const del = useMutation({
    mutationFn: () => api(`/api/businesses/${businessId}`, { method: "DELETE" }),
    onSuccess: () => {
      lastBusiness.clear();
      client.removeQueries({ queryKey: qk.business(businessId) });
      client.invalidateQueries({ queryKey: qk.businesses() });
      router.replace("/app");
    },
  });
  return (
    <Sheet className="space-y-3">
      <h2 className="font-semibold">{isDemo ? "Διαγραφή demo" : "Διαγραφή επιχείρησης"}</h2>
      <p className="text-sm text-ink-soft">
        {isDemo ? "Σβήνει την demo επιχείρηση και όλα τα δοκιμαστικά δεδομένα της." : "Σβήνει οριστικά την επιχείρηση, τα παραστατικά, τις κινήσεις και τα αρχεία της."}
      </p>
      {del.error ? <Notice tone="error">{del.error.message}</Notice> : null}
      <Button
        variant="danger"
        busy={del.isPending}
        onClick={() => {
          if (isDemo || prompt(`Γράψε την επωνυμία «${name}» για επιβεβαίωση`) === name) del.mutate();
        }}
      >
        {isDemo ? "Διαγραφή demo" : "Οριστική διαγραφή"}
      </Button>
    </Sheet>
  );
}
