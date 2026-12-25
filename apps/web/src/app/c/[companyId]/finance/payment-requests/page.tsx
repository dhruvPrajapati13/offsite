"use client";

import { useState } from "react";
import { HandCoins, Plus } from "lucide-react";
import { partyDisplayName, PAYMENT_REQUEST_STATUSES, PAYMENT_REQUEST_STATUS_LABELS } from "@offsite/shared";
import { usePermission } from "@/lib/company";
import { useOpenParam } from "@/lib/use-open-param";
import { formatDate, formatINR } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/form";
import { Badge, Card, EmptyState, ErrorState, LoadMore, Spinner } from "@/components/ui/misc";
import { usePaymentRequests, useProjectOptions } from "@/features/finance/api";
import { PaymentRequestDrawer, PaymentRequestFormDrawer, REQUEST_TONE } from "@/features/finance/payment-requests";

/** Requests for money from site. Finance viewers see all; others see the ones they raised. */
export default function PaymentRequestsPage() {
  const canCreate = usePermission("finance", "create");
  const [filters, setFilters] = useState({ status: "", projectId: "" });
  const [creating, setCreating] = useState(false);
  const [openId, setOpenId] = useOpenParam();
  const projects = useProjectOptions();
  const q = usePaymentRequests(filters);
  const data = q.data;
  const filtered = !!(filters.status || filters.projectId);

  return (
    <div className="space-y-4">
      {data && !data.ownOnly && (
        <div className="grid gap-3 sm:grid-cols-3">
          <Total label="Awaiting approval" value={data.totals.pending} tone="text-amber-700" />
          <Total label="Approved, to pay" value={data.totals.toPay} tone="text-sky-700" />
          <Total label="Paid" value={data.totals.paid} tone="text-emerald-700" />
        </div>
      )}

      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-wrap items-end gap-2">
          <label className="text-xs text-muted">
            <span className="mb-1 block">Status</span>
            <Select className="w-44" value={filters.status} onChange={(e) => setFilters((f) => ({ ...f, status: e.target.value }))}>
              <option value="">Any status</option>
              {PAYMENT_REQUEST_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {PAYMENT_REQUEST_STATUS_LABELS[s]}
                </option>
              ))}
            </Select>
          </label>
          <label className="text-xs text-muted">
            <span className="mb-1 block">Project</span>
            <Select className="w-52" value={filters.projectId} onChange={(e) => setFilters((f) => ({ ...f, projectId: e.target.value }))}>
              <option value="">All</option>
              <option value="company">Company (office) only</option>
              {projects.data?.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </Select>
          </label>
          {filtered && (
            <Button variant="ghost" onClick={() => setFilters({ status: "", projectId: "" })}>
              Clear
            </Button>
          )}
        </div>
        {canCreate && (
          <Button onClick={() => setCreating(true)}>
            <Plus className="h-4 w-4" /> New request
          </Button>
        )}
      </div>

      {data?.ownOnly && <p className="text-xs text-muted">You can see the requests you raised.</p>}

      <Card>
        {q.isLoading ? (
          <Spinner label="Loading payment requests" />
        ) : q.error ? (
          <ErrorState error={q.error} onRetry={() => q.refetch()} />
        ) : !q.rows.length ? (
          <EmptyState icon={<HandCoins className="h-5 w-5" />} title={filtered ? "No requests match" : "No payment requests yet"}>
            {filtered ? "Try different filters." : "Site teams ask for money here; requests are approved and then paid from a bank or cash account."}
          </EmptyState>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-line text-left text-xs text-muted">
                  <th className="px-4 py-2.5 font-medium">Raised</th>
                  <th className="px-4 py-2.5 font-medium">For</th>
                  <th className="hidden px-4 py-2.5 font-medium lg:table-cell">Project</th>
                  <th className="hidden px-4 py-2.5 font-medium md:table-cell">Needed by</th>
                  <th className="px-4 py-2.5 font-medium">Status</th>
                  <th className="px-4 py-2.5 text-right font-medium">Amount</th>
                </tr>
              </thead>
              <tbody>
                {q.rows.map((r) => (
                  <tr
                    key={r.id}
                    tabIndex={0}
                    onClick={() => setOpenId(r.id)}
                    onKeyDown={(e) => e.key === "Enter" && setOpenId(r.id)}
                    className={cn("cursor-pointer border-b border-line last:border-0 hover:bg-surface/70 focus:bg-surface/70 focus:outline-none", r.status === "rejected" && "opacity-60")}
                  >
                    <td className="whitespace-nowrap px-4 py-2.5">
                      <p className="text-muted">{formatDate(r.createdAt)}</p>
                      <p className="text-xs text-muted">{r.requestedByName}</p>
                    </td>
                    <td className="max-w-72 px-4 py-2.5">
                      <p className="truncate">{r.purpose}</p>
                      {partyDisplayName(r) && <p className="truncate text-xs text-muted">To {partyDisplayName(r)}</p>}
                    </td>
                    <td className="hidden max-w-48 truncate px-4 py-2.5 lg:table-cell">{r.project?.name ?? <span className="text-muted">Company (office)</span>}</td>
                    <td className="hidden whitespace-nowrap px-4 py-2.5 text-muted md:table-cell">{formatDate(r.neededBy)}</td>
                    <td className="px-4 py-2.5">
                      <Badge tone={REQUEST_TONE[r.status]}>{r.status === "pending" && r.waitingOn ? `Awaiting ${r.waitingOn}` : PAYMENT_REQUEST_STATUS_LABELS[r.status]}</Badge>
                    </td>
                    <td className="num whitespace-nowrap px-4 py-2.5 text-right font-medium">{formatINR(r.amount, true)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <LoadMore list={q} />
          </div>
        )}
      </Card>

      <PaymentRequestFormDrawer open={creating} onClose={() => setCreating(false)} onSaved={(id) => setOpenId(id)} />
      <PaymentRequestDrawer requestId={openId} onClose={() => setOpenId(null)} />
    </div>
  );
}

function Total({ label, value, tone }: { label: string; value: number; tone: string }) {
  return (
    <Card className="p-4">
      <p className="text-xs font-medium text-muted">{label}</p>
      <p className={cn("num mt-1.5 text-lg font-semibold", tone)}>{formatINR(value)}</p>
    </Card>
  );
}
