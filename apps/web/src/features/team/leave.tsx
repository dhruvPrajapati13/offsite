"use client";

import { useState } from "react";
import { CalendarOff } from "lucide-react";
import { useCompanyId } from "@/lib/company";
import { formatDate } from "@/lib/format";
import { useOpenParam } from "@/lib/use-open-param";
import { cn } from "@/lib/utils";
import { Drawer } from "@/components/ui/overlay";
import { Badge, Card, EmptyState, ErrorState, Spinner, segItem, segTrack } from "@/components/ui/misc";
import { HistoryPanel } from "@/features/audit/history";
import { ApprovalBadge, ApprovalPanel } from "@/features/approvals/components";
import { AttachmentList } from "@/features/site/attachments";
import { localIso, useLeaveBalances, useLeaveRequest, useLeaveRequests, type LeaveRequest } from "./api";

const FILTERS = [
  { value: "pending", label: "Pending" },
  { value: "approved", label: "Approved" },
  { value: "rejected", label: "Rejected" },
  { value: "", label: "All" },
];

export function leaveDates(r: Pick<LeaveRequest, "fromDate" | "toDate" | "halfDay">) {
  if (r.fromDate === r.toDate) return `${formatDate(r.fromDate)}${r.halfDay ? " (half day)" : ""}`;
  return `${formatDate(r.fromDate)} – ${formatDate(r.toDate)}`;
}

export function LeaveStatus({ r }: { r: Pick<LeaveRequest, "status" | "waitingOn"> }) {
  return <ApprovalBadge status={r.status} waitingOn={r.waitingOn} showApproved />;
}

/** Leave requests across the company, with approvals, and everyone's balances. */
export function LeaveBoard() {
  const [view, setView] = useState<"requests" | "balances">("requests");
  const [status, setStatus] = useState("pending");
  const [openId, setOpenId] = useOpenParam();
  const requests = useLeaveRequests(status);

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className={segTrack} role="tablist" aria-label="View">
          {(["requests", "balances"] as const).map((v) => (
            <button
              key={v}
              role="tab"
              aria-selected={view === v}
              onClick={() => setView(v)}
              className={segItem(view === v)}
            >
              {v === "requests" ? "Requests" : "Balances"}
            </button>
          ))}
        </div>
        {view === "requests" && (
          <div className="flex gap-1.5 phone:flex-wrap" role="group" aria-label="Filter by status">
            {FILTERS.map((f) => (
              <button
                key={f.value}
                aria-pressed={status === f.value}
                onClick={() => setStatus(f.value)}
                className={cn(
                  "rounded-full border px-3 py-1 text-[13px] phone:py-2",
                  status === f.value ? "border-brand-300 bg-brand-50 font-medium text-brand-700" : "border-line bg-white hover:bg-surface",
                )}
              >
                {f.label}
              </button>
            ))}
          </div>
        )}
      </div>

      {view === "balances" ? (
        <Balances />
      ) : (
        <Card>
          {requests.isLoading ? (
            <Spinner label="Loading leave" />
          ) : requests.error ? (
            <ErrorState error={requests.error} onRetry={() => requests.refetch()} />
          ) : !requests.data?.length ? (
            <EmptyState icon={<CalendarOff className="h-5 w-5" />} title={status === "pending" ? "No leave waiting" : "No leave requests"}>
              Leave requests made earlier show here.
            </EmptyState>
          ) : (
            <table className="card-table w-full text-sm">
              <thead>
                <tr className="border-b border-line text-left text-xs text-muted">
                  <th className="px-4 py-2.5 font-medium">Person</th>
                  <th className="px-4 py-2.5 font-medium">Leave</th>
                  <th className="px-4 py-2.5 font-medium">Dates</th>
                  <th className="px-4 py-2.5 text-right font-medium">Days</th>
                  <th className="px-4 py-2.5 font-medium">Status</th>
                </tr>
              </thead>
              <tbody>
                {requests.data.map((r) => (
                  <tr key={r.id} onClick={() => setOpenId(r.id)} className="cursor-pointer border-b border-line last:border-0 hover:bg-surface/70">
                    <td className="px-4 py-2.5 font-medium" data-cell="title">{r.member.name}</td>
                    <td className="px-4 py-2.5" data-cell="meta">
                      {r.leaveType.name}
                      {!r.leaveType.paid && <span className="text-xs text-muted"> · unpaid</span>}
                    </td>
                    <td className="px-4 py-2.5 text-muted" data-cell="meta">{leaveDates(r)}</td>
                    <td className="num px-4 py-2.5 text-right" data-cell="status" data-after={r.days === 1 ? "day" : "days"}>{r.days}</td>
                    <td className="px-4 py-2.5" data-cell="amount">
                      <LeaveStatus r={r} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      )}

      <LeaveDrawer id={openId} onClose={() => setOpenId(null)} />
    </div>
  );
}

export function LeaveDrawer({ id, onClose }: { id: string | null; onClose: () => void }) {
  const companyId = useCompanyId();
  const leave = useLeaveRequest(id);
  const r = leave.data;
  return (
    <Drawer open={!!id} onClose={onClose} title={r ? `${r.leaveType.name} · ${r.member.name}` : "Leave request"} width="max-w-lg">
      {leave.isLoading ? (
        <Spinner label="Loading" />
      ) : leave.error || !r ? (
        <ErrorState error={leave.error} onRetry={() => leave.refetch()} />
      ) : (
        <div className="space-y-5">
          <div className="flex items-center gap-2">
            <LeaveStatus r={r} />
            {!r.leaveType.paid && <Badge>Unpaid</Badge>}
          </div>
          <dl className="grid grid-cols-2 gap-x-6 gap-y-3 text-sm">
            <div>
              <dt className="text-xs text-muted">Dates</dt>
              <dd>{leaveDates(r)}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted">Working days</dt>
              <dd className="num">{r.days}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted">Applied</dt>
              <dd>{formatDate(r.createdAt)}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted">Decided</dt>
              <dd>{r.decidedAt ? formatDate(r.decidedAt) : "—"}</dd>
            </div>
            <div className="col-span-2">
              <dt className="text-xs text-muted">Reason</dt>
              <dd>{r.reason ?? "—"}</dd>
            </div>
          </dl>
          <AttachmentList files={r.attachments} />
          <ApprovalPanel docType="leave_request" docId={r.id} alsoInvalidate={[["team", companyId]]} />
          <HistoryPanel recordId={r.id} />
        </div>
      )}
    </Drawer>
  );
}

function Balances() {
  const year = Number(localIso().slice(0, 4));
  const balances = useLeaveBalances(year);
  if (balances.isLoading) return <Spinner label="Loading balances" />;
  if (balances.error || !balances.data) return <ErrorState error={balances.error} onRetry={() => balances.refetch()} />;
  const types = balances.data.rows[0]?.balances.map((b) => b.leaveType) ?? [];
  if (!types.length) {
    return (
      <Card>
        <EmptyState title="No leave types yet">Add leave types in Setup.</EmptyState>
      </Card>
    );
  }
  return (
    <Card className="overflow-x-auto">
      <table className="card-table w-full min-w-[640px] text-sm">
        <thead>
          <tr className="border-b border-line text-left text-xs text-muted">
            <th className="px-4 py-2.5 font-medium">Person · {year}</th>
            {types.map((t) => (
              <th key={t.id} className="px-4 py-2.5 text-right font-medium" title={t.name}>
                {t.code}
                <span className="block font-normal">{t.paid ? "left / quota" : "taken"}</span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {balances.data.rows.map((row) => (
            <tr key={row.member.id} className="border-b border-line last:border-0">
              <td className="px-4 py-2.5 font-medium" data-cell="title">{row.member.name}</td>
              {row.balances.map((b) => (
                <td key={b.leaveType.id} className="num px-4 py-2.5 text-right" data-label={`${b.leaveType.name} ${b.available === null ? "taken" : "left"}`}>
                  <div>
                    {b.available === null ? (
                      b.used
                    ) : (
                      <>
                        <span className={cn("font-medium", b.available <= 0 && "text-red-700")}>{b.available}</span>
                        <span className="text-muted"> / {b.quota + b.carried}</span>
                      </>
                    )}
                    {b.pending > 0 && <span className="block text-[11px] text-amber-700">{b.pending} pending</span>}
                  </div>
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}
