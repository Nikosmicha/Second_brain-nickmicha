import { formatEUR } from "@/lib/finance/money";
import { formatDateEl } from "@/lib/finance/dates";

export const eur = (cents: number, compact = false) => formatEUR(cents, { compact });
export const date = (iso: string) => formatDateEl(iso);
export const shortDate = (iso: string) => {
  const months = ["Ιαν", "Φεβ", "Μαρ", "Απρ", "Μαΐ", "Ιουν", "Ιουλ", "Αυγ", "Σεπ", "Οκτ", "Νοε", "Δεκ"];
  return `${Number(iso.slice(8, 10))} ${months[Number(iso.slice(5, 7)) - 1]}`;
};
