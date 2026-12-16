import Link from "next/link";
import { APP_NAME } from "@/lib/brand";

export default function Landing() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-lg flex-col px-5 pb-10 pt-[max(env(safe-area-inset-top),28px)]">
      <p className="text-lg font-bold text-olive">{APP_NAME}</p>
      <h1 className="mt-10 text-[2.4rem] font-bold leading-[1.08] tracking-tight">Πόσα από τα λεφτά στην τράπεζα είναι πραγματικά δικά σου;</h1>
      <p className="mt-4 text-lg leading-relaxed text-ink-soft">
        Βλέπεις τζίρο, καθαρό κέρδος και διαθέσιμο ταμείο κάθε επιχείρησής σου, αφού αφαιρεθούν ο ΦΠΑ, οι εισφορές και ο φόρος που θα έρθει.
      </p>

      <figure className="mt-8 rounded-[var(--radius-card)] bg-sheet p-5" aria-label="Παράδειγμα">
        <p className="text-sm text-ink-soft">Διαθέσιμο ταμείο</p>
        <p className="num mt-1 text-4xl font-bold">8.412,30 €</p>
        <div className="mt-4 flex h-5 overflow-hidden rounded-full" aria-hidden>
          <div className="h-full w-[64%] bg-olive" />
          <div className="hatch-coin h-full w-[36%]" />
        </div>
        <figcaption className="mt-2 flex justify-between text-xs">
          <span className="text-olive-deep">Δικά σου</span>
          <span className="text-[#7a5410]">Του Δημοσίου: 4.731,90 €</span>
        </figcaption>
      </figure>

      <ul className="mt-8 space-y-3 text-[15px]">
        <li><strong>myDATA, τράπεζα, φωτογραφίες.</strong> Τα παραστατικά έρχονται μόνα τους ή με μια φωτογραφία.</li>
        <li><strong>Πολλές επιχειρήσεις.</strong> Αλλάζεις από τη μία στην άλλη με ένα πάτημα, ή τις βλέπεις όλες μαζί.</li>
        <li><strong>Βοηθός που δεν μαντεύει νούμερα.</strong> Ρωτάς στα ελληνικά, τα ποσά βγαίνουν από τους υπολογισμούς και παραπέμπουν στα παραστατικά.</li>
      </ul>

      <div className="mt-auto pt-10">
        <Link href="/login" className="flex h-13 items-center justify-center rounded-xl bg-olive text-base font-semibold text-white">
          Σύνδεση ή εγγραφή
        </Link>
        <p className="mt-3 text-center text-xs text-ink-faint">
          Δωρεάν. Οι εκτιμήσεις φόρων δεν αντικαθιστούν τον λογιστή σου. <Link href="/privacy" className="underline">Απόρρητο</Link>
        </p>
      </div>
    </main>
  );
}
