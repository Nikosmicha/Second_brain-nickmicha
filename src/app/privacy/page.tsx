import type { Metadata } from "next";
import Link from "next/link";
import { APP_NAME } from "@/lib/brand";

export const metadata: Metadata = { title: "Απόρρητο" };

export default function PrivacyPage() {
  return (
    <main className="mx-auto max-w-lg px-5 py-10 leading-relaxed">
      <Link href="/" className="text-sm font-semibold text-olive">{APP_NAME}</Link>
      <h1 className="mt-4 text-3xl font-bold">Απόρρητο και δεδομένα</h1>
      <div className="mt-6 space-y-4 text-[15px] text-ink-soft">
        <p><strong className="text-ink">Τι αποθηκεύεται.</strong> Το email σου, οι επιχειρήσεις που δημιουργείς, τα παραστατικά, οι κινήσεις τράπεζας που ανεβάζεις και τα αρχεία παραστατικών. Βρίσκονται σε βάση Supabase στην Ευρωπαϊκή Ένωση.</p>
        <p><strong className="text-ink">Ποιος τα βλέπει.</strong> Μόνο εσύ και όσους προσθέσεις σε μια επιχείρηση. Η απομόνωση εφαρμόζεται μέσα στη βάση (Row-Level Security), όχι μόνο στην εφαρμογή.</p>
        <p><strong className="text-ink">Κλειδιά myDATA και AI.</strong> Αποθηκεύονται κρυπτογραφημένα (AES-256-GCM) και δεν επιστρέφονται ποτέ στον browser.</p>
        <p><strong className="text-ink">Τεχνητή νοημοσύνη.</strong> Όταν φωτογραφίζεις παραστατικό ή ρωτάς τον βοηθό, η εικόνα ή η ερώτηση μαζί με συνοπτικά οικονομικά στοιχεία στέλνονται στον πάροχο AI (Google Gemini ή Anthropic). Στο δωρεάν πακέτο του Gemini η Google μπορεί να χρησιμοποιεί τα δεδομένα για να βελτιώνει τις υπηρεσίες της. Αν δεν το θέλεις, βάλε στις Ρυθμίσεις δικό σου κλειδί από πληρωμένο λογαριασμό ή μη χρησιμοποιείς τις λειτουργίες AI. Οι ΑΦΜ αντισυμβαλλομένων δεν στέλνονται στον βοηθό.</p>
        <p><strong className="text-ink">Διαγραφή.</strong> Από τις Ρυθμίσεις κάθε επιχείρησης τη διαγράφεις οριστικά, μαζί με αρχεία και κινήσεις. Για διαγραφή λογαριασμού επικοινώνησε με τον διαχειριστή της εφαρμογής.</p>
        <p><strong className="text-ink">Φορολογικές εκτιμήσεις.</strong> Είναι ενδεικτικές, βασίζονται στις τιμές του φορολογικού προφίλ που ορίζεις και δεν αποτελούν φορολογική ή λογιστική συμβουλή.</p>
      </div>
    </main>
  );
}
