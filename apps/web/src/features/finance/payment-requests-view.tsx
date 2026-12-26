"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Download, HandCoins, Plus } from "lucide-react";
import { partyDisplayName, partyTypeLabel, PAYMENT_REQUEST_KIND_LABELS, PAYMENT_REQUEST_KINDS, PAYMENT_REQUEST_STATUSES, PAYMENT_REQUEST_STATUS_LABELS } from "@offsite/shared";
import { downloadFile } from "@/lib/api";
import { useCompanyId, usePermission } from "@/lib/company";
import { useOpenParam } from "@/lib/use-open-param";
import { formatDate, formatINR } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/form";
import { SearchSelect } from "@/components/ui/search-select";
import { Card, EmptyState, ErrorState, LoadMore, Spinner } from "@/components/ui/misc";
import { useParties } from "@/features/parties/api";
import { paymentRequestsBase, requestQuery, usePaymentRequests, useProjectOptions, type PaymentRequestFilters } from "./api";
import { PaymentRequestDrawer, PaymentRequestFormDrawer, RequestBadges } from "./payment-requests";

const EMPTY: PaymentRequestFilters = { status: "", kind: "", partyId: "", projectId: "" };

/**
 * Requests for money from site: every one in company Finance, or one project's on its Transactions page.
 * Finance viewers see all; others see the ones they raised.
 */
export function PaymentRequestsView({ projectId }: { projectId?: string }) {
  const companyId = useCompanyId();
  const canCreate = usePermission(projectId ? "finance" : "companyFinance", "create");
  const [filters, setFilters] = useState<PaymentRequestFilters>(EMPTY);
  const parties = useParties();
  const [creating, setCreating] = useState(false);
  const [openId, setOpenId] = useOpenParam();
  const [exporting, setExporting] = useState(false);
  const projects = useProjectOptions(!projectId);
  const q = usePaymentRequests(filters, projectId);
  const data = q.data;
  const filtered = Object.values(filters).some(Boolean);
  const set = (k: keyof PaymentRequestFilters) => (e: { target: { value: string } }) => setFilters((f) => ({ ...f, [k]: e.target.value }));

  async function exportXlsx() {
    setExporting(true);
    try {
      await downloadFile(`${paymentRequestsBase(companyId, projectId)}/export?${requestQuery(filters)}`, "payment-requests.xlsx");
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setExporting(false);
    }
  }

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
            <Select className="w-44" value={filters.status} onChange={set("status")}>
              <option value="">Any status</option>
              {PAYMENT_REQUEST_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {PAYMENT_REQUEST_STATUS_LABELS[s]}
                </option>
              ))}
            </Select>
          </label>
          <label className="text-xs text-muted">
            <span className="mb-1 block">For</span>
            <Select className="w-52" value={filters.kind} onChange={set("kind")}>
              <option value="">Anything</option>
              {PAYMENT_REQUEST_KINDS.map((k) => (
                <option key={k} value={k}>
                  {PAYMENT_REQUEST_KIND_LABELS[k]}
                </option>
              ))}
            </Select>
          </label>
          <div className="text-xs text-muted">
            <span className="mb-1 block">Party</span>
            <SearchSelect
              aria-label="Party"
              className="w-52"
              value={filters.partyId}
              placeholder="Any party"
              searchPlaceholder="Search parties"
              options={[{ value: "", label: "Any party" }, ...(parties.data ?? []).map((p) => ({ value: p.id, label: p.name, hint: partyTypeLabel(p) }))]}
              onChange={(value) => set("partyId")({ target: { value } })}
            />
          </div>
          {!projectId && (
            <label className="text-xs text-muted">
              <span className="mb-1 block">Project</span>
              <Select className="w-52" value={filters.projectId} onChange={set("projectId")}>
                <option value="">All</option>
                <option value="company">Company (office) only</option>
                {projects.data?.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </Select>
            </label>
          )}
          {filtered && (
            <Button variant="ghost" onClick={() => setFilters(EMPTY)}>
              Clear
            </Button>
          )}
        </div>
        <div className="flex gap-2">
          {projectId && (
            <Button variant="secondary" onClick={exportXlsx} loading={exporting}>
              <Download className="h-4 w-4" /> Export
            </Button>
          )}
          {canCreate && (
            <Button onClick={() => setCreating(true)}>
              <Plus className="h-4 w-4" /> {projectId ? "Payment Request" : "New request"}
            </Button>
          )}
        </div>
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
            <table className="w-full text-sm max-sm:block max-sm:min-w-0">
              {/* On a phone each request is a card: party and amount, then details and status. */}
              <thead className="max-sm:sr-only">
                <tr className="border-b border-line text-left text-xs text-muted">
                  <th className="hidden px-4 py-2.5 font-medium md:table-cell">Number</th>
                  <th className="px-4 py-2.5 font-medium">Party name</th>
                  <th className="px-4 py-2.5 font-medium">Details</th>
                  {!projectId && <th className="hidden px-4 py-2.5 font-medium lg:table-cell">Project</th>}
                  <th className="hidden px-4 py-2.5 font-medium md:table-cell">Due date</th>
                  <th className="px-4 py-2.5 font-medium">Status</th>
                  <th className="px-4 py-2.5 text-right font-medium">Amount</th>
                </tr>
              </thead>
              <tbody className="max-sm:block">
                {q.rows.map((r) => (
                  <tr
                    key={r.id}
                    tabIndex={0}
                    onClick={() => setOpenId(r.id)}
                    onKeyDown={(e) => e.key === "Enter" && setOpenId(r.id)}
                    className={cn(
                      "cursor-pointer border-b border-line last:border-0 hover:bg-surface/70 focus:bg-surface/70 focus:outline-none",
                      "max-sm:grid max-sm:grid-cols-[minmax(0,1fr)_auto] max-sm:gap-x-3 max-sm:gap-y-1 max-sm:p-4 max-sm:[&_td]:p-0",
                      r.status === "rejected" && "opacity-60",
                    )}
                  >
                    <td className="hidden whitespace-nowrap px-4 py-2.5 text-muted md:table-cell">{r.number}</td>
                    <td className="max-w-56 truncate px-4 py-2.5 max-sm:font-medium">{partyDisplayName(r) ?? <span className="text-muted">No party</span>}</td>
                    <td className="max-w-72 px-4 py-2.5 max-sm:row-start-2">
                      <p className="truncate">{r.purpose}</p>
                      <p className="truncate text-xs text-muted">
                        {[r.kind !== "other" && PAYMENT_REQUEST_KIND_LABELS[r.kind], r.source?.label, r.requestedByName, formatDate(r.createdAt)].filter(Boolean).join(" · ")}
                      </p>
                    </td>
                    {!projectId && <td className="hidden max-w-48 truncate px-4 py-2.5 lg:table-cell">{r.project?.name ?? <span className="text-muted">Company (office)</span>}</td>}
                    <td className="hidden whitespace-nowrap px-4 py-2.5 text-muted md:table-cell">{formatDate(r.neededBy)}</td>
                    <td className="px-4 py-2.5 max-sm:col-start-2 max-sm:row-start-2 max-sm:text-right">
                      <RequestBadges request={r} />
                    </td>
                    <td className="num whitespace-nowrap px-4 py-2.5 text-right font-medium max-sm:col-start-2 max-sm:row-start-1">{formatINR(r.amount, true)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <LoadMore list={q} />
          </div>
        )}
      </Card>

      <PaymentRequestFormDrawer open={creating} onClose={() => setCreating(false)} onSaved={(id) => setOpenId(id)} prefill={projectId ? { projectId } : undefined} />
      <PaymentRequestDrawer projectId={projectId} requestId={openId} onClose={() => setOpenId(null)} />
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
