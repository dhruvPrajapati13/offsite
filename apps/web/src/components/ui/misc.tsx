"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Loader2, MoreHorizontal } from "lucide-react";
import { cn, initials } from "@/lib/utils";

export function Card({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cn("rounded-2xl border border-line bg-white shadow-sm", className)}>{children}</div>;
}

const badgeTones = {
  neutral: "bg-ink-50 text-text-2 ring-ink-200/70",
  brand: "bg-brand-50 text-brand-700 ring-brand-200/70",
  green: "bg-emerald-50 text-emerald-700 ring-emerald-200/70",
  amber: "bg-amber-50 text-amber-800 ring-amber-200/80",
  red: "bg-red-50 text-red-700 ring-red-200/70",
  blue: "bg-sky-50 text-sky-800 ring-sky-200/70",
};
export function Badge({ tone = "neutral", className, children }: { tone?: keyof typeof badgeTones; className?: string; children: ReactNode }) {
  return (
    <span className={cn("inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium leading-4 ring-1 ring-inset whitespace-nowrap", badgeTones[tone], className)}>
      {children}
    </span>
  );
}

/** Segmented toggle (views and filters): one quiet track, the selected item lifts onto white. */
export const segTrack = "inline-flex w-fit max-w-full overflow-x-auto rounded-xl bg-ink-100/80 p-1 text-sm ring-1 ring-inset ring-line";
export const segItem = (active: boolean, className?: string) =>
  cn(
    "inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-sm whitespace-nowrap transition-[color,background-color,box-shadow] duration-150",
    active ? "bg-white font-semibold text-brand-700 shadow-sm ring-1 ring-ink-950/5" : "text-muted hover:text-text",
    className,
  );

export function Spinner({ label = "Loading" }: { label?: string }) {
  return (
    <div className="flex items-center justify-center gap-2 py-16 text-sm text-muted" role="status">
      <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
      {label}…
    </div>
  );
}

export function EmptyState({ icon, title, children, action }: { icon?: ReactNode; title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
      {icon && <div className="mb-4 flex h-11 w-11 items-center justify-center rounded-2xl border border-brand-100 bg-brand-50 text-brand-700 [&_svg]:h-5 [&_svg]:w-5">{icon}</div>}
      <h3 className="text-sm font-semibold text-text">{title}</h3>
      {children && <p className="mt-1 max-w-sm text-sm text-muted">{children}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function ErrorState({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  return (
    <EmptyState
      title="Couldn't load this"
      action={
        onRetry && (
          <button onClick={onRetry} className="text-sm font-medium text-brand-700 hover:underline">
            Try again
          </button>
        )
      }
    >
      {error instanceof Error ? error.message : "Something went wrong."}
    </EmptyState>
  );
}

export function Avatar({ name, color, size = "md", src }: { name: string; color?: string; size?: "sm" | "md" | "lg"; src?: string | null }) {
  const dims = { sm: "h-7 w-7 text-[11px]", md: "h-9 w-9 text-xs", lg: "h-12 w-12 text-sm" }[size];
  if (src) return <img src={src} alt="" className={cn("rounded-lg object-cover", dims)} />;
  return (
    <span
      className={cn("inline-flex shrink-0 items-center justify-center rounded-lg font-semibold text-white shadow-[inset_0_0_0_1px_rgb(255_255_255/0.08)]", dims)}
      style={{ backgroundColor: color ?? "#475569" }}
      aria-hidden
    >
      {initials(name)}
    </span>
  );
}

export function ProgressBar({ value }: { value: number }) {
  const v = Math.max(0, Math.min(100, value));
  return (
    <div className="flex items-center gap-2">
      <div className="h-1.5 w-24 min-w-12 overflow-hidden rounded-full bg-ink-100" role="progressbar" aria-valuenow={v} aria-valuemin={0} aria-valuemax={100}>
        <div className={cn("h-full rounded-full", v >= 100 ? "bg-emerald-500" : "bg-progress")} style={{ width: `${v}%` }} />
      </div>
      <span className="num w-10 text-xs font-medium text-text-2">{v.toFixed(v % 1 ? 1 : 0)}%</span>
    </div>
  );
}

export interface MenuItem {
  label: string;
  onClick: () => void;
  danger?: boolean;
  icon?: ReactNode;
  hidden?: boolean;
}

/** Row "⋮" menu. */
export function RowMenu({ items, label = "More actions" }: { items: MenuItem[]; label?: string }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);
  const visible = items.filter((i) => !i.hidden);
  if (!visible.length) return null;
  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={(e) => {
          e.stopPropagation();
          setOpen((o) => !o);
        }}
        className="rounded-lg p-2 text-muted transition-colors hover:bg-ink-100 hover:text-text aria-expanded:bg-ink-100"
      >
        <MoreHorizontal className="h-4 w-4" />
      </button>
      {open && (
        <div role="menu" className="menu-enter absolute right-0 z-30 mt-1 min-w-44 rounded-xl border border-line bg-white p-1 shadow-pop">
          {visible.map((item) => (
            <button
              key={item.label}
              role="menuitem"
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setOpen(false);
                item.onClick();
              }}
              className={cn(
                "flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sm transition-colors [&_svg]:h-4 [&_svg]:w-4",
                item.danger ? "text-red-700 hover:bg-red-50" : "text-text hover:bg-ink-50",
              )}
            >
              {item.icon}
              {item.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function PageHeader({ title, description, actions }: { title: string; description?: string; actions?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
      <div>
        <h1 className="text-[28px] leading-9 font-semibold tracking-[-0.04em] text-ink-950 sm:text-[32px] sm:leading-10">{title}</h1>
        {description && <p className="mt-1.5 max-w-2xl text-sm text-muted">{description}</p>}
      </div>
      {actions && <div className="flex max-w-full flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

/** Under a long list: loads the next page. */
export function LoadMore({ list }: { list: { more: { has: boolean; loading: boolean; failed: boolean; load: () => void } } }) {
  const { has, loading, failed, load } = list.more;
  if (!has) return null;
  return (
    <div className="border-t border-line px-4 py-3 text-center">
      <button type="button" onClick={load} disabled={loading} className="text-sm font-medium text-brand-700 hover:underline disabled:opacity-60">
        {loading ? "Loading…" : failed ? "Couldn't load more. Try again" : "Load more"}
      </button>
    </div>
  );
}
