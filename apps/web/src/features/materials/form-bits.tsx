"use client";

import { useState, type ReactNode } from "react";
import { toast } from "sonner";
import { Plus, Trash2, X } from "lucide-react";
import { parseDecimal } from "@offsite/shared";
import { ApiError } from "@/lib/api";
import { cn } from "@/lib/utils";
import { Input } from "@/components/ui/form";

/** Field errors from the API keyed by path ("lines.0.quantity"); other errors become a toast. */
export function useApiErrors() {
  const [errors, setErrors] = useState<Record<string, string>>({});
  const fail = (e: unknown) => {
    if (e instanceof ApiError && e.fieldErrors.length) {
      setErrors(Object.fromEntries(e.fieldErrors.map((f) => [f.path, f.message])));
      toast.error(e.fieldErrors[0].message);
    } else {
      setErrors({});
      toast.error(e instanceof Error ? e.message : "Something went wrong");
    }
  };
  return { errors, fail, clear: () => setErrors({}), get: (path: string) => errors[path] };
}

/** Small uppercase-free label over a value, used in the form header rows. */
export function Labelled({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  return (
    <label className={cn("block space-y-1", className)}>
      <span className="block text-xs font-medium text-muted">{label}</span>
      {children}
    </label>
  );
}

/** Quantity input with the unit shown inside on the right. */
export function QtyInput({
  value,
  onChange,
  unit,
  error,
  label = "Quantity",
  autoFocus,
}: {
  value: string;
  onChange: (v: string) => void;
  unit: string;
  error?: string;
  label?: string;
  autoFocus?: boolean;
}) {
  return (
    <div className="space-y-1">
      <div className="relative">
        <Input
          inputMode="decimal"
          aria-label={label}
          aria-invalid={!!error}
          value={value}
          autoFocus={autoFocus}
          onChange={(e) => onChange(e.target.value)}
          onFocus={(e) => e.target.select()}
          className="pr-16"
        />
        <span className="pointer-events-none absolute right-2 top-1.5 rounded bg-brand-50 px-2 py-0.5 text-xs font-medium text-brand-700">{unit}</span>
      </div>
      {error && <p className="text-xs text-red-600">{error}</p>}
    </div>
  );
}

/** A material line card with a delete button. */
export function LineCard({ title, subtitle, right, onRemove, children }: { title: string; subtitle?: ReactNode; right?: ReactNode; onRemove?: () => void; children: ReactNode }) {
  return (
    <div className="rounded-lg border border-line p-3">
      <div className="mb-2 flex items-start justify-between gap-2">
        <div>
          <p className="text-sm font-medium text-text">{title}</p>
          {subtitle && <p className="text-xs text-muted">{subtitle}</p>}
        </div>
        <div className="flex items-center gap-2">
          {right}
          {onRemove && (
            <button type="button" onClick={onRemove} className="rounded p-1 text-muted hover:bg-surface hover:text-red-700" aria-label={`Remove ${title}`}>
              <Trash2 className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>
      {children}
    </div>
  );
}

/** "+ Add something" link that reveals an optional field; the field gets an "x" to hide and clear it. */
export function OptionalField({
  label,
  shown,
  onShow,
  onHide,
  children,
}: {
  label: string;
  shown: boolean;
  onShow: () => void;
  onHide: () => void;
  children: ReactNode;
}) {
  if (!shown) {
    return (
      <button type="button" onClick={onShow} className="inline-flex items-center gap-1 text-[13px] font-medium text-brand-600 hover:underline">
        <Plus className="h-3.5 w-3.5" /> {label}
      </button>
    );
  }
  return (
    <div className="flex items-start gap-2">
      <button type="button" onClick={onHide} className="mt-2 rounded p-0.5 text-muted hover:text-red-700" aria-label={`Remove ${label.replace(/^Add /, "").toLowerCase()}`}>
        <X className="h-4 w-4" />
      </button>
      <div className="flex-1">{children}</div>
    </div>
  );
}

/** Number typed in a form → number (blank → 0). */
export const toNum = (v: string | number | null | undefined) => {
  if (v === null || v === undefined) return 0;
  const n = parseDecimal(v);
  return Number.isFinite(n) ? n : 0;
};
