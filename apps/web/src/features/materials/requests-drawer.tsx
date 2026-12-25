"use client";

import { useState } from "react";
import { toast } from "sonner";
import { CheckCircle2, Clock, MessageSquare, ShoppingCart, ThumbsDown, ThumbsUp, Truck } from "lucide-react";
import { REQUEST_TAB_LABELS, REQUEST_TABS, type RequestTab } from "@offsite/shared";
import { api } from "@/lib/api";
import { useCompanyId, usePermission } from "@/lib/company";
import { formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input, Select, Textarea } from "@/components/ui/form";
import { Dialog, Drawer } from "@/components/ui/overlay";
import { Badge, EmptyState, ErrorState, Spinner, segItem, segTrack } from "@/components/ui/misc";
import { ApprovalSteps } from "@/features/approvals/components";
import { AttachmentList } from "@/features/site/attachments";
import { fmtQty, projectBase, useInvalidateMaterials, useMaterialCategories, useMaterialRequest, useMaterialRequests, useProjectMaterials, type RequestRow } from "./api";
import { PartySelect } from "./party-select";
import type { ReceiveLine } from "./received-form";

/** "Material request" drawer: requests by status, approve/reject, mark ordered, receive. */
export function RequestsDrawer({
  open,
  onClose,
  projectId,
  projectName,
  initialTab = "pending",
  onReceive,
  onOrder,
}: {
  open: boolean;
  onClose: () => void;
  projectId: string;
  projectName: string;
  initialTab?: RequestTab;
  onReceive: (lines: ReceiveLine[], partyId?: string) => void;
  /** Starts a purchase order with the chosen items. */
  onOrder: (rows: RequestRow[]) => void;
}) {
  const [tab, setTab] = useState<RequestTab>(initialTab);
  const [number, setNumber] = useState("");
  const [materialId, setMaterialId] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [deciding, setDeciding] = useState<RequestRow | null>(null);
  const [viewing, setViewing] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [ordering, setOrdering] = useState(false);
  const canApprove = usePermission("project", "approve");
  const canEdit = usePermission("project", "edit");
  const canOrder = usePermission("purchasing", "create");
  const categories = useMaterialCategories();
  const materials = useProjectMaterials(projectId);
  const list = useMaterialRequests(projectId, { tab, number: number.trim() || undefined, materialId: materialId || undefined, categoryId: categoryId || undefined }, open);
  const rows = list.rows;

  const toggle = (id: string) =>
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const chosen = rows.filter((r) => selected.has(r.lineId));
  const receiveChosen = () =>
    onReceive(
      chosen.map((r) => ({
        material: r.material,
        quantity: String(Math.max(0, r.quantity - r.received)),
        requestLine: { lineId: r.lineId, number: r.number, remaining: Math.max(0, r.quantity - r.received) },
      })),
      chosen.every((r) => r.orderedParty?.id === chosen[0]?.orderedParty?.id) ? chosen[0]?.orderedParty?.id : undefined,
    );

  return (
    <Drawer open={open} onClose={onClose} title="Material request" width="max-w-xl">
      <div className="space-y-4">
        <div className={cn(segTrack, "grid w-full grid-cols-4")} role="tablist">
          {REQUEST_TABS.map((t) => (
            <button
              key={t}
              role="tab"
              aria-selected={tab === t}
              type="button"
              onClick={() => {
                setTab(t);
                setSelected(new Set());
              }}
              className={segItem(tab === t)}
            >
              {REQUEST_TAB_LABELS[t]}
            </button>
          ))}
        </div>
        <div className="grid grid-cols-3 gap-2">
          <Input placeholder="MR number" value={number} onChange={(e) => setNumber(e.target.value)} aria-label="MR number" />
          <Select value={materialId} onChange={(e) => setMaterialId(e.target.value)} aria-label="Material name">
            <option value="">Material name</option>
            {materials.data?.groups.flatMap((g) =>
              g.items.map((i) => (
                <option key={i.material.id} value={i.material.id}>
                  {i.material.name}
                </option>
              )),
            )}
          </Select>
          <Select value={categoryId} onChange={(e) => setCategoryId(e.target.value)} aria-label="Category">
            <option value="">Category</option>
            {categories.data?.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>
        </div>

        {list.isLoading ? (
          <Spinner />
        ) : list.error ? (
          <ErrorState error={list.error} onRetry={() => list.refetch()} />
        ) : !rows.length ? (
          <EmptyState title={`No ${REQUEST_TAB_LABELS[tab].toLowerCase()} requests`} />
        ) : (
          <ul className="divide-y divide-line rounded-lg border border-line">
            {rows.map((r) => {
              const d = new Date(`${r.date}T00:00:00`);
              const selectable = (tab === "approved" || tab === "ordered") && !r.fullyReceived;
              return (
                <li key={r.lineId} className="flex items-center gap-3 px-3 py-3">
                  {selectable && (canApprove || canEdit || canOrder) && (
                    <input type="checkbox" className="h-4 w-4 accent-brand-600" checked={selected.has(r.lineId)} onChange={() => toggle(r.lineId)} aria-label={`Select ${r.material.name} ${r.number}`} />
                  )}
                  <div className="w-11 shrink-0 rounded-md bg-surface py-1 text-center text-xs leading-tight text-muted">
                    <span className="block text-sm font-semibold text-text">{d.getDate()}</span>
                    {d.toLocaleString("en-IN", { month: "short" })}
                  </div>
                  <button type="button" className="min-w-0 flex-1 text-left" onClick={() => setViewing(r.requestId)}>
                    <p className="truncate text-sm font-semibold text-text">{r.material.name}</p>
                    <p className="truncate text-xs text-muted">
                      {r.number}, {projectName}
                    </p>
                    <p className="text-xs text-muted">
                      In stock: {fmtQty(r.inStock)} {r.material.unit}
                      {r.orderedParty && ` · Ordered from ${r.orderedParty.name}`}
                      {r.orders.length > 0 && ` · ${r.orders.map((o) => o.number).join(", ")}`}
                    </p>
                  </button>
                  <div className="w-20 text-center">
                    <p className="text-sm font-semibold">{fmtQty(r.quantity)}</p>
                    <p className="text-xs text-muted">{r.material.unit}</p>
                  </div>
                  <div className="w-32 text-right">
                    {tab === "pending" &&
                      (r.canDecide ? (
                        <Button size="sm" onClick={() => setDeciding(r)}>
                          Approve/Reject
                        </Button>
                      ) : (
                        <Badge tone="amber">
                          <Clock className="h-3 w-3" /> Pending
                        </Badge>
                      ))}
                    {tab === "approved" && (
                      <Badge tone="green">
                        <CheckCircle2 className="h-3 w-3" /> Approved
                      </Badge>
                    )}
                    {tab === "ordered" &&
                      (r.fullyReceived ? (
                        <Badge tone="green">Received</Badge>
                      ) : (
                        <span className="text-xs text-muted">
                          <Badge tone="blue">{r.received > 0 ? "Part received" : "Ordered"}</Badge>
                          <span className="mt-1 block">
                            {fmtQty(r.received)} / {fmtQty(r.quantity)} received
                          </span>
                        </span>
                      ))}
                    {tab === "rejected" && <Badge tone="red">Rejected</Badge>}
                  </div>
                </li>
              );
            })}
          </ul>
        )}

        {chosen.length > 0 && (
          <div className="sticky bottom-0 flex items-center justify-between gap-2 rounded-lg border border-line bg-white p-3 shadow-sm">
            <span className="text-sm text-muted">{chosen.length} selected</span>
            <div className="flex flex-wrap justify-end gap-2">
              {canApprove && tab === "approved" && (
                <Button size="sm" variant="secondary" onClick={() => setOrdering(true)}>
                  <Truck className="h-3.5 w-3.5" /> Mark ordered
                </Button>
              )}
              {canOrder && tab === "approved" && (
                <Button size="sm" onClick={() => onOrder(chosen)}>
                  <ShoppingCart className="h-3.5 w-3.5" /> Create PO
                </Button>
              )}
              {canEdit && (
                <Button size="sm" variant={canOrder && tab === "approved" ? "secondary" : "primary"} onClick={receiveChosen}>
                  Receive at site
                </Button>
              )}
            </div>
          </div>
        )}
      </div>
      <DecisionDialog projectId={projectId} row={deciding} onClose={() => setDeciding(null)} />
      <RequestDetailDialog projectId={projectId} requestId={viewing} onClose={() => setViewing(null)} />
      <MarkOrderedDialog
        open={ordering}
        projectId={projectId}
        lineIds={chosen.map((r) => r.lineId)}
        onClose={() => setOrdering(false)}
        onDone={() => {
          setSelected(new Set());
          setTab("ordered");
        }}
      />
    </Drawer>
  );
}

/** Approve or reject a request: who asked and when, a comment, and the decision. */
function DecisionDialog({ projectId, row, onClose }: { projectId: string; row: RequestRow | null; onClose: () => void }) {
  const companyId = useCompanyId();
  const invalidate = useInvalidateMaterials();
  const detail = useMaterialRequest(projectId, row?.requestId ?? null);
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState<"approve" | "reject" | null>(null);
  if (!row) return null;
  const r = detail.data;

  async function decide(decision: "approve" | "reject") {
    setBusy(decision);
    try {
      const res = await api<{ status: string }>(`${projectBase(companyId, projectId)}/material-requests/${row!.requestId}/decision`, {
        method: "POST",
        body: { decision, comment: comment.trim() || null },
      });
      await invalidate();
      toast.success(decision === "reject" ? "Request rejected" : res.status === "approved" ? "Request approved" : "Approved — sent to the next level");
      setComment("");
      onClose();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  return (
    <Dialog open onClose={onClose} title="Approval">
      <div className="space-y-4 text-text">
        {!r ? (
          <Spinner />
        ) : (
          <>
            <ol className="space-y-3 border-l-2 border-line pl-4">
              <li className="relative">
                <span className="absolute -left-[23px] top-0.5 rounded-full bg-white text-emerald-600">
                  <CheckCircle2 className="h-4 w-4" />
                </span>
                <p className="text-xs text-muted">Requested by</p>
                <p className="text-sm font-medium">{r.requestedBy}</p>
                <p className="text-xs text-muted">{new Date(r.createdAt).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}</p>
              </li>
              <li className="relative">
                <span className="absolute -left-[23px] top-0.5 rounded-full bg-white text-amber-500">
                  <Clock className="h-4 w-4" />
                </span>
                <p className="text-xs text-muted">Pending</p>
              </li>
            </ol>
            <p className="text-sm">
              <span className="font-medium">{r.number}</span> ·{" "}
              {r.lines.map((l) => `${l.material.name} ${fmtQty(l.quantity)} ${l.material.unit}`).join(", ")}
            </p>
            {r.notes && <p className="rounded-md bg-surface px-3 py-2 text-sm text-muted">“{r.notes}”</p>}
            {r.approval && <ApprovalSteps request={r.approval} />}
            <Textarea rows={2} placeholder="Add comment" value={comment} onChange={(e) => setComment(e.target.value)} aria-label="Comment" />
            <div className="flex gap-2">
              <Button size="sm" className="bg-emerald-600 hover:bg-emerald-700" onClick={() => decide("approve")} loading={busy === "approve"} disabled={!!busy}>
                <ThumbsUp className="h-3.5 w-3.5" /> Approve
              </Button>
              <Button size="sm" variant="outline-danger" onClick={() => decide("reject")} loading={busy === "reject"} disabled={!!busy}>
                <ThumbsDown className="h-3.5 w-3.5" /> Reject
              </Button>
            </div>
          </>
        )}
      </div>
    </Dialog>
  );
}

function RequestDetailDialog({ projectId, requestId, onClose }: { projectId: string; requestId: string | null; onClose: () => void }) {
  const detail = useMaterialRequest(projectId, requestId);
  if (!requestId) return null;
  const r = detail.data;
  return (
    <Dialog open onClose={onClose} title={r ? `Material request ${r.number}` : "Material request"}>
      <div className="space-y-3 text-text">
        {!r ? (
          <Spinner />
        ) : (
          <>
            <p className="text-xs text-muted">
              {formatDate(r.date)} · Requested by {r.requestedBy}
            </p>
            <ul className="divide-y divide-line rounded-md border border-line">
              {r.lines.map((l) => (
                <li key={l.id} className="flex justify-between gap-3 px-3 py-2 text-sm">
                  <span>
                    {l.material.name}
                    {l.specs && <span className="block text-xs text-muted">{l.specs}</span>}
                  </span>
                  <span className="text-right">
                    {fmtQty(l.quantity)} {l.material.unit}
                    {r.status === "approved" && (
                      <span className="block text-xs text-muted">
                        {l.ordered > 0 && `${fmtQty(l.ordered)} ordered · `}{fmtQty(l.received)} received
                      </span>
                    )}
                  </span>
                </li>
              ))}
            </ul>
            {r.notes && <p className="text-sm text-muted">“{r.notes}”</p>}
            {r.attachments.length > 0 && <AttachmentList files={r.attachments} size="sm" />}
            {r.approval ? (
              <ApprovalSteps request={r.approval} />
            ) : (
              r.status !== "pending" && (
                <p className="flex items-start gap-1.5 text-sm">
                  <MessageSquare className="mt-0.5 h-3.5 w-3.5 text-muted" />
                  <span>
                    {r.status === "approved" ? "Approved" : "Rejected"}
                    {r.decidedBy && ` by ${r.decidedBy}`}
                    {r.decidedAt && `, ${formatDate(r.decidedAt)}`}
                    {r.decisionComment && <span className="block text-muted">“{r.decisionComment}”</span>}
                  </span>
                </p>
              )
            )}
          </>
        )}
      </div>
    </Dialog>
  );
}

function MarkOrderedDialog({ open, projectId, lineIds, onClose, onDone }: { open: boolean; projectId: string; lineIds: string[]; onClose: () => void; onDone: () => void }) {
  const companyId = useCompanyId();
  const invalidate = useInvalidateMaterials();
  const [partyId, setPartyId] = useState("");
  const [busy, setBusy] = useState(false);
  async function save() {
    setBusy(true);
    try {
      await api(`${projectBase(companyId, projectId)}/material-requests/mark-ordered`, { method: "POST", body: { lineIds, partyId: partyId || null } });
      await invalidate();
      toast.success("Marked as ordered");
      onDone();
      onClose();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Mark as ordered"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={save} loading={busy}>
            Mark ordered
          </Button>
        </>
      }
    >
      <div className="space-y-2 text-text">
        <p className="text-sm text-muted">
          {lineIds.length} item{lineIds.length === 1 ? "" : "s"} move to Ordered. Pick the vendor if you know it; receipts can then be grouped by vendor.
        </p>
        <PartySelect value={partyId} onChange={setPartyId} placeholder="Vendor" />
      </div>
    </Dialog>
  );
}
