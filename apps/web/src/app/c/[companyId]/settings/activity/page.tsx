"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { History } from "lucide-react";
import type { AuditEntry } from "@offsite/shared";
import { api } from "@/lib/api";
import { useCompanyId } from "@/lib/company";
import { usePaged } from "@/lib/use-paged";
import { RequireAdmin } from "@/components/common/guard";
import { FilterBar } from "@/components/ui/filter-bar";
import { Input, Select } from "@/components/ui/form";
import { Card, EmptyState, ErrorState, LoadMore, Spinner } from "@/components/ui/misc";
import { actionLabel, AuditFields, entityLabel, formatWhen } from "@/features/audit/history";
import { useMembers } from "@/features/settings/api";

const EMPTY = { entity: "", userId: "", from: "", to: "" };

export default function ActivityPage() {
  return (
    <RequireAdmin>
      <ActivityLog />
    </RequireAdmin>
  );
}

/** Every change in the company: who, when, and the old and new values. */
function ActivityLog() {
  const companyId = useCompanyId();
  const [filters, setFilters] = useState(EMPTY);
  const members = useMembers();
  const entities = useQuery({ queryKey: ["audit", companyId, "entities"], queryFn: () => api<string[]>(`/companies/${companyId}/audit/entities`) });
  const params = new URLSearchParams(Object.entries(filters).filter(([, v]) => v));
  const list = usePaged({ queryKey: ["audit", companyId, "list", filters], path: `/companies/${companyId}/audit?${params}`, rows: (page: AuditEntry[]) => page, keep: true });
  const set = (k: keyof typeof EMPTY, v: string) => setFilters((f) => ({ ...f, [k]: v }));
  const filtered = Object.values(filters).some(Boolean);

  return (
    <Card>
      <div className="border-b border-line px-5 py-4">
        <h2 className="text-sm font-semibold">Activity log</h2>
        <p className="mt-0.5 text-xs text-muted">Every change in the company. Aadhaar, PAN and bank numbers are kept as their last four digits.</p>
        <div className="mt-4">
          <FilterBar count={Object.values(filters).filter(Boolean).length} onClear={() => setFilters(EMPTY)}>
            <Select className="w-44" aria-label="Kind of record" value={filters.entity} onChange={(e) => set("entity", e.target.value)}>
              <option value="">Everything</option>
              {entities.data?.map((e) => (
                <option key={e} value={e}>
                  {entityLabel(e)}
                </option>
              ))}
            </Select>
            <Select className="w-44" aria-label="Person" value={filters.userId} onChange={(e) => set("userId", e.target.value)}>
              <option value="">Everyone</option>
              {members.data?.map((m) => (
                <option key={m.id} value={m.userId}>
                  {m.name}
                </option>
              ))}
            </Select>
            <label className="half text-xs text-muted">
              <span className="mb-1 block md:hidden">From</span>
              <Input type="date" className="w-40" aria-label="From" value={filters.from} onChange={(e) => set("from", e.target.value)} />
            </label>
            <label className="half text-xs text-muted">
              <span className="mb-1 block md:hidden">To</span>
              <Input type="date" className="w-40" aria-label="To" value={filters.to} onChange={(e) => set("to", e.target.value)} />
            </label>
          </FilterBar>
        </div>
      </div>
      {list.isLoading ? (
        <Spinner label="Loading activity" />
      ) : list.error ? (
        <ErrorState error={list.error} onRetry={() => list.refetch()} />
      ) : !list.rows.length ? (
        <EmptyState icon={<History className="h-5 w-5" />} title={filtered ? "Nothing matches these filters" : "Nothing recorded yet"} />
      ) : (
        <ul className="divide-y divide-line">
          {list.rows.map((e) => (
            <li key={e.id} className="grid gap-x-6 gap-y-1 px-5 py-3 text-sm sm:grid-cols-[11rem_1fr]">
              <div className="text-xs text-muted">
                <p>{formatWhen(e.at)}</p>
                <p className="mt-0.5 font-medium text-text-2">{e.by ?? "Offsite"}</p>
              </div>
              <div className="min-w-0">
                <p>
                  <span className="font-medium">{actionLabel(e.action)}</span> {entityLabel(e.entity).toLowerCase()}
                  {e.title && <span className="text-text-2"> · {e.title}</span>}
                </p>
                <AuditFields entry={e} />
              </div>
            </li>
          ))}
        </ul>
      )}
      <LoadMore list={list} />
    </Card>
  );
}
