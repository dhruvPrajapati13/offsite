"use client";

import type { ReactNode } from "react";
import { boqStatusLabel, GST_RATES, type BoqStatus } from "@offsite/shared";
import { Badge } from "@/components/ui/misc";
import { Select } from "@/components/ui/form";
import { cn } from "@/lib/utils";

export const fmtQty = (n: number) => new Intl.NumberFormat("en-IN", { maximumFractionDigits: 3 }).format(n);
export const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
export const str = (n: number | string | null | undefined) => (n === null || n === undefined ? "" : String(n));

export function BoqStatusBadge({ boq }: { boq: { status: BoqStatus; revision: number } }) {
  return <Badge tone={boq.status === "agreed" ? "green" : boq.revision > 0 ? "amber" : "neutral"}>{boqStatusLabel(boq)}{boq.revision > 1 ? ` · Rev ${boq.revision}` : ""}</Badge>;
}

export function GstSelect({ value, onChange, ...rest }: { value: string; onChange: (v: string) => void; id?: string; "aria-label"?: string; className?: string }) {
  return (
    <Select {...rest} value={value} onChange={(e) => onChange(e.target.value)}>
      {GST_RATES.map((r) => (
        <option key={r} value={r}>
          {r === 0 ? "No GST" : `${r}%`}
        </option>
      ))}
    </Select>
  );
}

export function Figure({ label, value, hint, tone, children }: { label: string; value: string; hint?: string; tone?: "red"; children?: ReactNode }) {
  return (
    <div className="rounded-2xl border border-line bg-white p-4 shadow-xs phone:px-3 phone:py-2.5">
      <p className="text-xs font-medium text-muted">{label}</p>
      <p className={cn("num mt-1.5 text-xl font-semibold tracking-tight phone:mt-0.5 phone:text-lg", tone === "red" && "text-red-700")}>{value}</p>
      {hint && <p className="mt-0.5 text-xs text-muted">{hint}</p>}
      {children}
    </div>
  );
}

export function SumRow({ label, children, strong }: { label: string; children: ReactNode; strong?: boolean }) {
  return (
    <div className={cn("flex justify-between gap-4", strong ? "border-t border-line pt-1.5 font-semibold text-text" : "text-muted")}>
      <dt>{label}</dt>
      <dd className={cn("num", !strong && "text-text")}>{children}</dd>
    </div>
  );
}
