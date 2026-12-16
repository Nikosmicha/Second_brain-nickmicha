"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { clsx } from "clsx";
import { Gauge, MessageCircle, PiggyBank, ReceiptText } from "lucide-react";

export function BottomNav({ businessId, reviewCount }: { businessId: string; reviewCount?: number }) {
  const pathname = usePathname();
  const base = `/app/b/${businessId}`;
  const items = [
    { href: base, label: "Επισκόπηση", icon: Gauge, exact: true },
    { href: `${base}/transactions`, label: "Κινήσεις", icon: ReceiptText, badge: reviewCount },
    { href: `${base}/taxes`, label: "Φόροι", icon: PiggyBank },
    { href: `${base}/assistant`, label: "Βοηθός", icon: MessageCircle },
  ];
  return (
    <nav aria-label="Κύρια πλοήγηση" className="safe-bottom fixed inset-x-0 bottom-0 z-30 border-t border-line bg-sheet/95 backdrop-blur">
      <ul className="mx-auto grid max-w-lg grid-cols-4">
        {items.map((it) => {
          const active = it.exact ? pathname === it.href : pathname.startsWith(it.href);
          const Icon = it.icon;
          return (
            <li key={it.href}>
              <Link
                href={it.href}
                aria-current={active ? "page" : undefined}
                className={clsx("relative flex h-16 flex-col items-center justify-center gap-1 text-[11px] font-medium", active ? "text-olive" : "text-ink-faint")}
              >
                <Icon className="size-[22px]" strokeWidth={active ? 2.4 : 1.8} aria-hidden />
                {it.label}
                {it.badge ? (
                  <span className="num absolute right-[22%] top-2 min-w-5 rounded-full bg-coin px-1 text-center text-[10px] font-bold leading-5 text-white" aria-label={`${it.badge} προς έλεγχο`}>
                    {it.badge > 99 ? "99+" : it.badge}
                  </span>
                ) : null}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
