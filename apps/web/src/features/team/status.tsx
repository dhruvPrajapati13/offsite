import { STAFF_STATUS_CODES, STAFF_STATUS_LABELS, type StaffStatus } from "@offsite/shared";
import { cn } from "@/lib/utils";

/** Colours per status, used for chips, register cells and calendar days. */
export const STATUS_STYLE: Record<StaffStatus, string> = {
  present: "bg-emerald-50 text-emerald-700 ring-emerald-200",
  half_day: "bg-amber-50 text-amber-700 ring-amber-200",
  absent: "bg-red-50 text-red-700 ring-red-200",
  paid_leave: "bg-sky-50 text-sky-700 ring-sky-200",
  unpaid_leave: "bg-violet-50 text-violet-700 ring-violet-200",
  week_off: "bg-slate-100 text-slate-500 ring-slate-200",
  holiday: "bg-pink-50 text-pink-700 ring-pink-200",
};

export function StatusChip({ status, className }: { status: StaffStatus | null; className?: string }) {
  if (!status) return <span className={cn("text-xs text-muted", className)}>Not marked</span>;
  return (
    <span className={cn("inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset", STATUS_STYLE[status], className)}>
      {STAFF_STATUS_LABELS[status]}
    </span>
  );
}

/** Two-letter code in a coloured square, for the register and calendars. */
export function StatusCode({ status, title }: { status: StaffStatus | null; title?: string }) {
  if (!status) return <span className="text-muted/40" title={title}>·</span>;
  return (
    <span title={title ?? STAFF_STATUS_LABELS[status]} className={cn("inline-flex h-6 min-w-6 items-center justify-center rounded px-0.5 text-[10px] font-semibold ring-1 ring-inset", STATUS_STYLE[status])}>
      {STAFF_STATUS_CODES[status]}
    </span>
  );
}
