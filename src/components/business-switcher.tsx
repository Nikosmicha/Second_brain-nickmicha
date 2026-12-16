"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { clsx } from "clsx";
import { Check, ChevronDown, LayoutGrid, LogOut, Plus, Settings, Shield } from "lucide-react";
import { useBusinesses, useMe } from "@/lib/client/hooks";
import { LEGAL_FORM_LABELS } from "@/lib/finance/tax-profile";
import { BottomSheet } from "./ui";

const SHORT_FORM: Record<string, string> = { individual: "Ατομική", oe: "Ο.Ε.", ee: "Ε.Ε.", ike: "Ι.Κ.Ε.", ae: "Α.Ε." };

function Monogram({ name, active }: { name: string; active?: boolean }) {
  const letters = name
    .replace(/\(.*?\)/g, "")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0])
    .join("")
    .toUpperCase();
  return (
    <span className={clsx("grid size-9 shrink-0 place-items-center rounded-xl text-sm font-bold", active ? "bg-olive text-white" : "bg-olive-wash text-olive-deep")}>
      {letters || "?"}
    </span>
  );
}

/** Top-of-screen workspace switcher, Linear-style: current business, then a sheet with all of them. */
export function BusinessSwitcher({ currentId, currentName }: { currentId: string | null; currentName: string }) {
  const [open, setOpen] = useState(false);
  const router = useRouter();
  const { data: businesses } = useBusinesses();
  const { data: me } = useMe();

  const go = (href: string) => {
    setOpen(false);
    router.push(href);
  };

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="flex min-w-0 items-center gap-2.5 rounded-xl py-1 pr-2 text-left"
        aria-haspopup="dialog"
        aria-label={`Επιχείρηση: ${currentName}. Αλλαγή επιχείρησης`}
      >
        <Monogram name={currentName} active />
        <span className="min-w-0">
          <span className="block truncate text-[15px] font-semibold leading-tight">{currentName}</span>
          <span className="block text-xs text-ink-faint">Αλλαγή επιχείρησης</span>
        </span>
        <ChevronDown className="size-4 shrink-0 text-ink-faint" aria-hidden />
      </button>

      <BottomSheet open={open} onClose={() => setOpen(false)} title="Οι επιχειρήσεις σου">
        <ul className="-mx-2 max-h-[45dvh] overflow-y-auto">
          {(businesses ?? []).map((b) => (
            <li key={b.id}>
              <button
                type="button"
                onClick={() => go(`/app/b/${b.id}`)}
                className="flex w-full items-center gap-3 rounded-xl px-2 py-2.5 text-left hover:bg-olive-wash"
              >
                <Monogram name={b.name} active={b.id === currentId} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{b.name}</span>
                  <span className="block text-xs text-ink-faint" title={LEGAL_FORM_LABELS[b.legal_form]}>
                    {SHORT_FORM[b.legal_form]}
                    {b.afm ? `, ΑΦΜ ${b.afm}` : ""}
                    {b.role !== "owner" ? `, ${b.role === "viewer" ? "μόνο ανάγνωση" : "συντάκτης"}` : ""}
                  </span>
                </span>
                {b.id === currentId ? <Check className="size-5 text-olive" aria-label="Τρέχουσα" /> : null}
              </button>
            </li>
          ))}
        </ul>
        <div className="mt-3 grid gap-1 border-t border-line pt-3">
          {(businesses?.length ?? 0) > 1 ? (
            <button type="button" onClick={() => go("/app/all")} className="flex items-center gap-3 rounded-xl px-2 py-2.5 hover:bg-olive-wash">
              <LayoutGrid className="size-5 text-olive" aria-hidden /> Όλες μαζί
            </button>
          ) : null}
          <button type="button" onClick={() => go("/app/new")} className="flex items-center gap-3 rounded-xl px-2 py-2.5 hover:bg-olive-wash">
            <Plus className="size-5 text-olive" aria-hidden /> Προσθήκη επιχείρησης
          </button>
          {currentId ? (
            <button type="button" onClick={() => go(`/app/b/${currentId}/settings`)} className="flex items-center gap-3 rounded-xl px-2 py-2.5 hover:bg-olive-wash">
              <Settings className="size-5 text-olive" aria-hidden /> Ρυθμίσεις επιχείρησης
            </button>
          ) : null}
          {me?.user.isAdmin ? (
            <Link href="/admin" className="flex items-center gap-3 rounded-xl px-2 py-2.5 hover:bg-olive-wash">
              <Shield className="size-5 text-olive" aria-hidden /> Προσκλήσεις
            </Link>
          ) : null}
          <form action="/auth/signout" method="post">
            <button type="submit" className="flex w-full items-center gap-3 rounded-xl px-2 py-2.5 text-ink-soft hover:bg-olive-wash">
              <LogOut className="size-5" aria-hidden /> Αποσύνδεση {me?.user.email ? <span className="truncate text-xs text-ink-faint">({me.user.email})</span> : null}
            </button>
          </form>
        </div>
      </BottomSheet>
    </>
  );
}
