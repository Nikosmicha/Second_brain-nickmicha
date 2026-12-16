"use client";
import { clsx } from "clsx";
import { useEffect, useRef, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes } from "react";
import { eur } from "@/lib/client/format";

export function Button({
  variant = "primary",
  size = "md",
  className,
  busy,
  children,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "primary" | "secondary" | "ghost" | "danger"; size?: "sm" | "md" | "lg"; busy?: boolean }) {
  return (
    <button
      {...props}
      disabled={props.disabled || busy}
      className={clsx(
        "inline-flex items-center justify-center gap-2 rounded-xl font-semibold transition-colors disabled:opacity-50",
        size === "sm" && "h-9 px-3 text-sm",
        size === "md" && "h-11 px-4 text-[15px]",
        size === "lg" && "h-13 px-5 text-base",
        variant === "primary" && "bg-olive text-white hover:bg-olive-deep",
        variant === "secondary" && "border border-line bg-sheet text-ink hover:bg-olive-wash",
        variant === "ghost" && "text-olive hover:bg-olive-wash",
        variant === "danger" && "border border-brick/30 bg-sheet text-brick hover:bg-brick-wash",
        className,
      )}
    >
      {busy ? <span className="size-4 animate-spin rounded-full border-2 border-current border-r-transparent" aria-hidden /> : null}
      {children}
    </button>
  );
}

export function Sheet({ className, children }: { className?: string; children: ReactNode }) {
  return <section className={clsx("rounded-[var(--radius-card)] bg-sheet p-4 shadow-[0_1px_0_#dbe3dd]", className)}>{children}</section>;
}

export function Money({ cents, className, signed, compact }: { cents: number; className?: string; signed?: boolean; compact?: boolean }) {
  const text = eur(cents, compact);
  return (
    <span className={clsx("num", signed && cents < 0 && "text-brick", signed && cents > 0 && "text-olive", className)}>
      {signed && cents > 0 ? "+" : ""}
      {text}
    </span>
  );
}

export function Field({ label, hint, error, children }: { label: string; hint?: ReactNode; error?: string | null; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-sm font-medium text-ink-soft">{label}</span>
      {children}
      {hint && !error ? <span className="mt-1 block text-xs text-ink-faint">{hint}</span> : null}
      {error ? <span className="mt-1 block text-xs text-brick">{error}</span> : null}
    </label>
  );
}

const inputClass =
  "h-11 w-full rounded-xl border border-line bg-sheet px-3 text-[15px] text-ink placeholder:text-ink-faint focus:border-olive focus:outline-none";

export function Input(props: InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} className={clsx(inputClass, props.className)} />;
}

export function Select(props: SelectHTMLAttributes<HTMLSelectElement>) {
  return <select {...props} className={clsx(inputClass, "appearance-none bg-[length:12px] pr-8", props.className)} />;
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={clsx("animate-pulse rounded-lg bg-line/70", className)} aria-hidden />;
}

export function Notice({ tone = "info", children }: { tone?: "info" | "warn" | "error" | "ok"; children: ReactNode }) {
  return (
    <div
      role={tone === "error" ? "alert" : "status"}
      className={clsx(
        "rounded-xl px-3 py-2.5 text-sm",
        tone === "info" && "bg-olive-wash text-olive-deep",
        tone === "ok" && "bg-olive-wash text-olive-deep",
        tone === "warn" && "bg-coin-wash text-[#7a5410]",
        tone === "error" && "bg-brick-wash text-brick",
      )}
    >
      {children}
    </div>
  );
}

/** Bottom sheet dialog, the mobile pattern for pickers and forms. */
export function BottomSheet({ open, onClose, title, children }: { open: boolean; onClose: () => void; title: string; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      onClose={onClose}
      onClick={(e) => {
        if (e.target === ref.current) onClose();
      }}
      className="m-0 mt-auto max-h-[85dvh] w-full max-w-none rounded-t-3xl bg-sheet p-0 text-ink backdrop:bg-ink/40 sm:mx-auto sm:mb-auto sm:max-w-md sm:rounded-3xl"
      aria-label={title}
    >
      <div className="safe-bottom p-5">
        <div className="mx-auto mb-4 h-1 w-10 rounded-full bg-line sm:hidden" aria-hidden />
        <h2 className="mb-4 text-lg font-semibold">{title}</h2>
        {children}
      </div>
    </dialog>
  );
}

export function EmptyState({ title, body, action }: { title: string; body: string; action?: ReactNode }) {
  return (
    <div className="px-4 py-10 text-center">
      <p className="text-base font-semibold">{title}</p>
      <p className="mx-auto mt-1 max-w-xs text-sm text-ink-soft">{body}</p>
      {action ? <div className="mt-4 flex justify-center">{action}</div> : null}
    </div>
  );
}

export function Disclaimer({ children }: { children?: ReactNode }) {
  return (
    <p className="text-xs leading-relaxed text-ink-faint">
      {children ?? "Οι φόροι είναι εκτιμήσεις βάσει του φορολογικού προφίλ που έχετε ορίσει και δεν αντικαθιστούν τον λογιστή σας."}
    </p>
  );
}
