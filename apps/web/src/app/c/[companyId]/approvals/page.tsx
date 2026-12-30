"use client";

import Link from "next/link";
import { useState } from "react";
import { ArrowUpRight, ChevronDown, Inbox, Stamp } from "lucide-react";
import { APPROVAL_DOC_LABELS, type ApprovalRequestView } from "@offsite/shared";
import { RequirePermission } from "@/components/common/guard";
import { useCompany } from "@/lib/company";
import { formatDate, formatINR } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Select } from "@/components/ui/form";
import { Badge, Card, EmptyState, ErrorState, LoadMore, PageHeader, Spinner, segItem, segTrack } from "@/components/ui/misc";
import { ApprovalBadge, ApprovalSteps, DecisionBox } from "@/features/approvals/components";
import { useApprovals } from "@/features/approvals/api";

type View = "inbox" | "mine" | "all";
const OPEN_LABEL: Record<ApprovalRequestView["docType"], string> = {
  transaction: "Open the entry",
  payment_request: "Open the payment request",
  leave_request: "Open the leave application",
  payroll_run: "Open the payroll run",
  material_request: "Open the material requests",
  purchase_order: "Open the purchase order",
  work_order: "Open the work order",
};

export default function ApprovalsPage() {
  return <RequirePermission module="approvalInbox"><ApprovalsInbox /></RequirePermission>;
}

function ApprovalsInbox() {
  const isAdmin = useCompany()?.role.isAdmin;
  const [view, setView] = useState<View>("inbox");
  const [status, setStatus] = useState("");
  const list = useApprovals(view, view === "inbox" ? undefined : status || undefined);
  const tabs: [View, string][] = [
    ["inbox", "Waiting for me"],
    ["mine", "Raised by me"],
    ...(isAdmin ? [["all", "All requests"] as [View, string]] : []),
  ];

  return (
    <div className="max-w-5xl">
      <PageHeader title="Approvals" description="Payments, bills, orders, payment requests, leave and payroll that need a decision" />
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className={cn(segTrack, "phone:w-full")} role="tablist" aria-label="Approvals view">
          {tabs.map(([v, label]) => (
            <button
              key={v}
              role="tab"
              aria-selected={view === v}
              onClick={() => setView(v)}
              className={segItem(view === v, "phone:flex-1 phone:px-2 phone:text-[13px] phone:leading-5")}
            >
              {label}
            </button>
          ))}
        </div>
        {view !== "inbox" && (
          <Select aria-label="Status" className="w-40 phone:w-full" value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">Any status</option>
            <option value="pending">Pending</option>
            <option value="approved">Approved</option>
            <option value="rejected">Rejected</option>
          </Select>
        )}
      </div>

      {list.isLoading ? (
        <Spinner label="Loading approvals" />
      ) : list.error ? (
        <ErrorState error={list.error} onRetry={() => list.refetch()} />
      ) : !list.rows.length ? (
        <Card>
          <EmptyState icon={view === "inbox" ? <Inbox className="h-5 w-5" /> : <Stamp className="h-5 w-5" />} title={view === "inbox" ? "Nothing waiting for you" : "No requests"}>
            {view === "inbox"
              ? "When an entry needs your approval it shows up here and in the bell."
              : "Requests appear here when an approval rule applies. Rules are set in Settings › Multi-level approval."}
          </EmptyState>
        </Card>
      ) : (
        <ul className="space-y-3">
          {list.rows.map((r) => (
            <RequestCard key={r.id} request={r} defaultOpen={view === "inbox"} />
          ))}
        </ul>
      )}
      <LoadMore list={list} />
    </div>
  );
}

function RequestCard({ request: r, defaultOpen }: { request: ApprovalRequestView; defaultOpen: boolean }) {
  const [open, setOpen] = useState(defaultOpen && r.canAct);
  const current = r.steps.find((s) => s.status === "current");
  return (
    <li>
      <Card className="overflow-hidden">
        <button className="flex w-full items-start gap-4 px-5 py-4 phone:gap-2.5 phone:px-4 phone:py-3 text-left hover:bg-surface/60" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone="neutral">{APPROVAL_DOC_LABELS[r.docType]}</Badge>
              <ApprovalBadge status={r.status} waitingOn={current?.label} showApproved />
              {r.canAct && <Badge tone="brand">Your turn</Badge>}
            </div>
            <p className="mt-1.5 truncate text-sm font-medium phone:whitespace-normal">{r.title}</p>
            <p className="mt-0.5 text-xs text-muted">
              {r.projectName ?? "Company"} · raised by {r.requestedBy} · {formatDate(r.createdAt)} · level {Math.min(r.currentLevel, r.steps.length)} of {r.steps.length}
            </p>
          </div>
          {r.amount !== null && <p className="num shrink-0 text-base font-semibold">{formatINR(r.amount, true)}</p>}
          <ChevronDown className={cn("mt-1 h-4 w-4 shrink-0 text-muted transition-transform", open && "rotate-180")} aria-hidden />
        </button>
        {open && (
          <div className="grid gap-5 border-t border-line px-5 py-4 phone:px-4 md:grid-cols-2">
            <div>
              <p className="mb-2 text-xs font-medium text-muted">Approval steps</p>
              <ApprovalSteps request={r} />
            </div>
            <div className="space-y-3">
              {r.link && (
                <Link href={r.link} className="inline-flex items-center gap-1 text-sm phone:py-1.5 font-medium text-brand-700 hover:underline">
                  {OPEN_LABEL[r.docType]} <ArrowUpRight className="h-3.5 w-3.5" />
                </Link>
              )}
              <DecisionBox request={r} />
            </div>
          </div>
        )}
      </Card>
    </li>
  );
}
