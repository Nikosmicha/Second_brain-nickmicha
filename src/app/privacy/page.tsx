import type { Metadata } from "next";
import Link from "next/link";
import { APP_NAME } from "@/lib/brand";

export const metadata: Metadata = { title: "Απόρρητο" };

export default function PrivacyPage() {
  return (
    <main className="mx-auto max-w-lg px-5 py-10 leading-relaxed">
      <Link href="/app" className="text-sm font-semibold text-olive">{APP_NAME}</Link>
      <h1 className="mt-4 text-3xl font-bold">Πού μένουν τα δεδομένα σου</h1>
      <div className="mt-6 space-y-4 text-[15px] text-ink-soft">
        <p><strong className="text-ink">Μόνο στη συσκευή σου.</strong> Επιχειρήσεις, παραστατικά, κινήσεις τράπεζας, φωτογραφίες και κλειδιά αποθηκεύονται στον browser αυτής της συσκευής. Δεν υπάρχει λογαριασμός ούτε βάση δεδομένων στο internet, και κανείς άλλος δεν τα βλέπει, ακόμα κι αν ανοίξει την ίδια διεύθυνση.</p>
        <p><strong className="text-ink">Αντίγραφα.</strong> Αν σβήσεις τα δεδομένα του browser ή αλλάξεις συσκευή, τα δεδομένα χάνονται. Από τις Ρυθμίσεις κατεβάζεις αντίγραφο ασφαλείας και το επαναφέρεις όπου θέλεις.</p>
        <p><strong className="text-ink">myDATA.</strong> Η ΑΑΔΕ δεν δέχεται κλήσεις κατευθείαν από browser, οπότε ο συγχρονισμός περνά από τον server της εφαρμογής. Τα στοιχεία σύνδεσης στέλνονται μόνο για εκείνη την κλήση και δεν αποθηκεύονται.</p>
        <p><strong className="text-ink">Τεχνητή νοημοσύνη.</strong> Όταν φωτογραφίζεις παραστατικό ή ρωτάς τον βοηθό, η εικόνα ή η ερώτηση μαζί με συνοπτικά οικονομικά στοιχεία στέλνονται κατευθείαν από τη συσκευή στον πάροχο AI (Google Gemini ή Anthropic) με το δικό σου κλειδί. Στο δωρεάν πακέτο του Gemini η Google μπορεί να χρησιμοποιεί τα δεδομένα για να βελτιώνει τις υπηρεσίες της. Οι ΑΦΜ αντισυμβαλλομένων δεν στέλνονται στον βοηθό.</p>
        <p><strong className="text-ink">Φορολογικές εκτιμήσεις.</strong> Είναι ενδεικτικές, βασίζονται στις τιμές του φορολογικού προφίλ που ορίζεις και δεν αποτελούν φορολογική ή λογιστική συμβουλή.</p>
      </div>
    </main>
  );
}
