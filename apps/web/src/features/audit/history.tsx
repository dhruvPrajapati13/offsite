"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown } from "lucide-react";
import type { AuditEntry } from "@offsite/shared";
import { api } from "@/lib/api";
import { useCompany, useCompanyId } from "@/lib/company";
import { cn } from "@/lib/utils";
import { ErrorState, Spinner } from "@/components/ui/misc";

const words = (s: string) => {
  const w = s.replace(/[_.-]/g, " ").replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase();
  return w.charAt(0).toUpperCase() + w.slice(1);
};
export const entityLabel = words;

const PAST: Record<string, string> = {
  create: "Added", update: "Changed", delete: "Deleted", remove: "Removed", invite: "Added", approve: "Approved", reject: "Rejected", submit: "Submitted", reset_password: "Password reset", resend: "Sent again", cancel: "Cancelled", join: "Joined",
};
export const actionLabel = (a: string) => PAST[a] ?? words(a);

export const formatWhen = (iso: string) => new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" });

/** What changed: old value struck through, then the new one. */
export function AuditFields({ entry }: { entry: AuditEntry }) {
  if (!entry.fields.length) return null;
  return (
    <dl className="mt-1.5 space-y-1 text-[13px]">
      {entry.fields.map((f) => (
        <div key={f.label} className="flex flex-wrap gap-x-2">
          <dt className="text-muted">{f.label}</dt>
          <dd className="min-w-0 break-words">
            {f.from !== null && <span className={cn("text-muted", f.to !== null && "line-through")}>{f.from}</span>}
            {f.from !== null && f.to !== null && <span className="text-muted"> → </span>}
            {f.to !== null ? f.to : f.from !== null && entry.action === "update" ? <span className="text-muted"> (cleared)</span> : null}
          </dd>
        </div>
      ))}
    </dl>
  );
}

/** Who changed this record, when, and what. Shown to Admins at the foot of a document. */
export function HistoryPanel({ recordId }: { recordId: string }) {
  const companyId = useCompanyId();
  const isAdmin = useCompany()?.role.isAdmin;
  const [open, setOpen] = useState(false);
  const q = useQuery({
    queryKey: ["audit", companyId, "record", recordId],
    queryFn: () => api<AuditEntry[]>(`/companies/${companyId}/audit/record/${recordId}`),
    enabled: open && !!isAdmin,
    staleTime: 0,
  });
  if (!isAdmin) return null;
  return (
    <div className="border-t border-line pt-4">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="flex w-full items-center justify-between text-xs font-medium text-muted hover:text-text">
        History <ChevronDown className={cn("h-4 w-4 transition-transform", open && "rotate-180")} aria-hidden />
      </button>
      {open &&
        (q.isLoading ? (
          <Spinner />
        ) : q.error ? (
          <ErrorState error={q.error} onRetry={() => q.refetch()} />
        ) : (
          <ol className="mt-3 space-y-4 border-l-2 border-line pl-4 text-sm">
            {q.data?.map((e) => (
              <li key={e.id}>
                <p>
                  <span className="font-medium">{actionLabel(e.action)}</span> by {e.by ?? "Offsite"}
                </p>
                <p className="text-xs text-muted">{formatWhen(e.at)}</p>
                <AuditFields entry={e} />
              </li>
            ))}
            {!q.data?.length && <li className="text-muted">Nothing recorded yet.</li>}
          </ol>
        ))}
    </div>
  );
}
