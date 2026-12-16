"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { APP_NAME } from "@/lib/brand";
import { Button, Field, Input, Notice } from "@/components/ui";

export default function InvitePage() {
  const router = useRouter();
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const res = await fetch("/api/invite", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code }) });
    const body = await res.json().catch(() => ({}));
    setBusy(false);
    if (res.ok) router.replace("/app");
    else setError(body.error ?? "Ο κωδικός δεν έγινε δεκτός.");
  }
  return (
    <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center px-5 py-10">
      <p className="text-lg font-bold text-olive">{APP_NAME}</p>
      <h1 className="mt-6 text-3xl font-bold">Κωδικός πρόσκλησης</h1>
      <p className="mt-2 text-ink-soft">Η εφαρμογή είναι προς το παρόν μόνο με πρόσκληση. Βάλε τον κωδικό που σου έστειλαν.</p>
      <form onSubmit={submit} className="mt-6 space-y-3">
        <Field label="Κωδικός">
          <Input value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="ABCDE-FGHJK" autoCapitalize="characters" required />
        </Field>
        {error ? <Notice tone="error">{error}</Notice> : null}
        <Button type="submit" size="lg" className="w-full" busy={busy}>Συνέχεια</Button>
      </form>
      <form action="/auth/signout" method="post" className="mt-6 text-center">
        <button type="submit" className="text-sm text-ink-soft underline">Αποσύνδεση</button>
      </form>
    </main>
  );
}
