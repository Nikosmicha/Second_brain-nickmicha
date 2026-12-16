"use client";
import { Suspense, useState } from "react";
import { useSearchParams } from "next/navigation";
import { createBrowserSupabase } from "@/lib/supabase/browser";
import { APP_NAME } from "@/lib/brand";
import { supabaseConfigured } from "@/lib/config";
import { Button, Field, Input, Notice } from "@/components/ui";

export default function LoginPage() {
  return (
    <Suspense>
      <Login />
    </Suspense>
  );
}

function Login() {
  const params = useSearchParams();
  const [email, setEmail] = useState("");
  const [state, setState] = useState<"idle" | "sending" | "sent">("idle");
  const [error, setError] = useState<string | null>(params.get("error") ? "Ο σύνδεσμος έληξε ή χρησιμοποιήθηκε ήδη. Ζήτησε νέο." : null);

  const redirectTo = () => `${window.location.origin}/auth/callback`;

  async function sendLink(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setState("sending");
    const { error } = await createBrowserSupabase().auth.signInWithOtp({ email: email.trim(), options: { emailRedirectTo: redirectTo() } });
    if (error) {
      setError(error.status === 429 ? "Πολλές προσπάθειες. Δοκίμασε ξανά σε λίγα λεπτά." : "Δεν στάλθηκε ο σύνδεσμος. Έλεγξε το email.");
      setState("idle");
    } else setState("sent");
  }

  async function google() {
    setError(null);
    const { error } = await createBrowserSupabase().auth.signInWithOAuth({ provider: "google", options: { redirectTo: redirectTo() } });
    if (error) setError("Η σύνδεση με Google δεν είναι διαθέσιμη. Χρησιμοποίησε email.");
  }

  return (
    <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center px-5 py-10">
      <p className="text-lg font-bold text-olive">{APP_NAME}</p>
      <h1 className="mt-6 text-3xl font-bold">Σύνδεση</h1>
      <p className="mt-2 text-ink-soft">Θα σου στείλουμε σύνδεσμο στο email. Δεν χρειάζεται κωδικός.</p>

      {!supabaseConfigured ? (
        <div className="mt-6">
          <Notice tone="warn">Οι λογαριασμοί ενεργοποιούνται σύντομα. Ξαναδοκίμασε σε λίγο.</Notice>
        </div>
      ) : state === "sent" ? (
        <div className="mt-6">
          <Notice tone="ok">
            Στείλαμε σύνδεσμο στο <strong>{email}</strong>. Άνοιξέ τον από αυτή τη συσκευή για να μπεις.
          </Notice>
          <button type="button" className="mt-4 text-sm text-ink-soft underline" onClick={() => setState("idle")}>
            Άλλο email
          </button>
        </div>
      ) : (
        <form onSubmit={sendLink} className="mt-6 space-y-3">
          <Field label="Email">
            <Input type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="onoma@email.gr" />
          </Field>
          <Button type="submit" className="w-full" size="lg" busy={state === "sending"}>
            Αποστολή συνδέσμου
          </Button>
        </form>
      )}
      <div className="my-6 flex items-center gap-3 text-xs text-ink-faint" aria-hidden>
        <span className="h-px flex-1 bg-line" />ή<span className="h-px flex-1 bg-line" />
      </div>
      <Button variant="secondary" size="lg" onClick={google} disabled={!supabaseConfigured}>
        Σύνδεση με Google
      </Button>
      {error ? <div className="mt-4"><Notice tone="error">{error}</Notice></div> : null}
    </main>
  );
}
