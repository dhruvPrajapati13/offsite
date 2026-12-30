"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Check, CheckCircle2, Circle, CircleDot, SkipForward, XCircle } from "lucide-react";
import type { ApprovalDocType, ApprovalRequestView } from "@offsite/shared";
import { formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/form";
import { Badge } from "@/components/ui/misc";
import { useDecide, useDocumentApproval } from "./api";

/** Status chip for a document that may need approval. Approved shows nothing unless `showApproved`. */
export function ApprovalBadge({
  status,
  waitingOn,
  showApproved,
}: {
  status: "pending" | "approved" | "rejected" | string;
  waitingOn?: string | null;
  showApproved?: boolean;
}) {
  if (status === "pending") return <Badge tone="amber">{waitingOn ? `Awaiting ${waitingOn}` : "Pending approval"}</Badge>;
  if (status === "rejected") return <Badge tone="red">Rejected</Badge>;
  if (status === "approved" && showApproved) return <Badge tone="green">Approved</Badge>;
  return null;
}

/** Level-by-level progress of a request. */
export function ApprovalSteps({ request }: { request: ApprovalRequestView }) {
  return (
    <ol className="space-y-2.5">
      {request.steps.map((s) => (
        <li key={s.level} className="flex gap-2.5 text-sm">
          <span className="mt-0.5">
            {s.status === "done" ? (
              <CheckCircle2 className="h-4 w-4 text-emerald-600" />
            ) : s.status === "rejected" ? (
              <XCircle className="h-4 w-4 text-red-600" />
            ) : s.status === "current" ? (
              <CircleDot className="h-4 w-4 text-amber-600" />
            ) : s.status === "skipped" ? (
              <SkipForward className="h-4 w-4 text-muted" />
            ) : (
              <Circle className="h-4 w-4 text-muted/50" />
            )}
          </span>
          <div className="min-w-0">
            <p className={cn(s.status === "waiting" && "text-muted")}>
              Level {s.level} · {s.label}
              {s.status === "current" && <span className="text-amber-700"> — waiting</span>}
              {s.status === "skipped" && <span className="text-muted"> — skipped</span>}
            </p>
            {s.actedBy && (
              <p className="text-xs text-muted">
                {s.status === "rejected" ? "Rejected" : "Approved"} by {s.actedBy}
                {s.actedAt ? ` · ${formatDate(s.actedAt)}` : ""}
              </p>
            )}
            {s.comment && <p className="mt-0.5 text-xs text-text/80">“{s.comment}”</p>}
          </div>
        </li>
      ))}
    </ol>
  );
}

/** Approve / reject with an optional comment, for someone who can act on the request. */
/** `alsoInvalidate` is kept for callers; every query refreshes after a decision anyway. */
export function DecisionBox({ request, onDone }: { request: ApprovalRequestView; alsoInvalidate?: unknown[][]; onDone?: () => void }) {
  const [comment, setComment] = useState("");
  const decide = useDecide();
  if (!request.canAct) return null;
  const act = (decision: "approve" | "reject") =>
    decide.mutate(
      { requestId: request.id, decision, comment: comment.trim() || undefined },
      {
        onSuccess: (r) => {
          toast.success(decision === "reject" ? "Rejected" : r.status === "approved" ? "Approved" : "Approved — sent to the next level");
          setComment("");
          onDone?.();
        },
        onError: (e) => toast.error(e.message),
      },
    );
  return (
    <div className="space-y-2">
      <Textarea rows={2} placeholder="Comment (optional)" value={comment} onChange={(e) => setComment(e.target.value)} aria-label="Approval comment" />
      <div className="flex gap-2 phone:*:grow">
        <Button size="sm" onClick={() => act("approve")} loading={decide.isPending && decide.variables?.decision === "approve"}>
          <Check className="h-3.5 w-3.5" /> Approve
        </Button>
        <Button size="sm" variant="outline-danger" onClick={() => act("reject")} loading={decide.isPending && decide.variables?.decision === "reject"}>
          <XCircle className="h-3.5 w-3.5" /> Reject
        </Button>
      </div>
    </div>
  );
}

/**
 * Approval section for a document's detail view: steps, and approve/reject when it's your turn.
 * Renders nothing if the document never needed approval.
 */
export function ApprovalPanel({ docType, docId, alsoInvalidate }: { docType: ApprovalDocType; docId: string; alsoInvalidate?: unknown[][] }) {
  const { data: request } = useDocumentApproval(docType, docId);
  if (!request) return null;
  return (
    <section className="rounded-lg border border-line p-4">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">Approval</h3>
        <ApprovalBadge status={request.status} showApproved />
      </div>
      {request.reason && <p className="mb-3 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">{request.reason}</p>}
      <ApprovalSteps request={request} />
      {request.canAct && (
        <div className="mt-4 border-t border-line pt-4">
          <DecisionBox request={request} alsoInvalidate={alsoInvalidate} />
        </div>
      )}
    </section>
  );
}
