"use client";

import { useState } from "react";
import { toast } from "sonner";
import { ArrowDownLeft, ArrowUpRight, Trash2 } from "lucide-react";
import { MATERIAL_ENTRY_LABELS, MATERIAL_ENTRY_TYPES, STOCK_IN_TYPES, type MaterialEntryType } from "@offsite/shared";
import { api } from "@/lib/api";
import { useCompanyId, usePermission } from "@/lib/company";
import { formatDate, formatINR } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/form";
import { ConfirmDialog, Drawer } from "@/components/ui/overlay";
import { Badge, Card, EmptyState, ErrorState, LoadMore, Spinner } from "@/components/ui/misc";
import { AttachmentList } from "@/features/site/attachments";
import { fmtQty, projectBase, useInvalidateMaterials, useMaterialEntries, useMaterialEntry } from "./api";

const TONE: Record<MaterialEntryType, "green" | "red" | "amber" | "blue" | "neutral"> = {
  received: "green",
  transfer_in: "green",
  used: "red",
  wastage: "amber",
  transfer_out: "blue",
  returned: "neutral",
  sold: "blue",
};

/** "Recent entries" sub-tab: every stock entry on the project, newest first. */
export function RecentEntries({ projectId, onOpen }: { projectId: string; onOpen: (id: string) => void }) {
  const [type, setType] = useState<MaterialEntryType | "">("");
  const list = useMaterialEntries(projectId, { type });
  return (
    <Card>
      <div className="flex items-center justify-between border-b border-line p-3">
        <Select className="w-48 phone:w-full" value={type} onChange={(e) => setType(e.target.value as MaterialEntryType | "")} aria-label="Entry type">
          <option value="">All entries</option>
          {MATERIAL_ENTRY_TYPES.map((t) => (
            <option key={t} value={t}>
              {MATERIAL_ENTRY_LABELS[t]}
            </option>
          ))}
        </Select>
      </div>
      {list.isLoading ? (
        <Spinner />
      ) : list.error ? (
        <ErrorState error={list.error} onRetry={() => list.refetch()} />
      ) : !list.rows.length ? (
        <EmptyState title="No entries yet">Received, used, transferred, returned and sold material shows here.</EmptyState>
      ) : (
        <ul className="divide-y divide-line">
          {list.rows.map((e) => {
            const inward = STOCK_IN_TYPES.includes(e.type);
            return (
              <li key={e.id}>
                <button type="button" onClick={() => onOpen(e.id)} className="flex w-full items-start gap-3 px-4 py-3 text-left hover:bg-surface/60">
                  <span className={cn("mt-0.5 rounded-full p-1.5", inward ? "bg-emerald-50 text-emerald-700" : "bg-red-50 text-red-700")}>
                    {inward ? <ArrowDownLeft className="h-3.5 w-3.5" /> : <ArrowUpRight className="h-3.5 w-3.5" />}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-2">
                      <Badge tone={TONE[e.type]}>{MATERIAL_ENTRY_LABELS[e.type]}</Badge>
                      {e.number && <span className="text-xs font-medium text-muted">{e.number}</span>}
                      <span className="text-xs text-muted">{formatDate(e.date)}</span>
                    </span>
                    <span className="mt-1 block truncate text-sm text-text">
                      {e.lines.map((l) => `${l.material.name} ${fmtQty(l.quantity - l.defectQty)} ${l.material.unit}`).join(", ")}
                    </span>
                    {e.counterpart && <span className="block truncate text-xs text-muted">{e.counterpart}</span>}
                  </span>
                  <span className="shrink-0 text-xs text-muted phone:hidden">{e.createdByName}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <LoadMore list={list} />
    </Card>
  );
}

/** One stock entry with its lines, and delete. */
export function EntryDetailDrawer({ projectId, entryId, onClose }: { projectId: string; entryId: string | null; onClose: () => void }) {
  const companyId = useCompanyId();
  const canEdit = usePermission("project", "edit");
  const invalidate = useInvalidateMaterials();
  const detail = useMaterialEntry(projectId, entryId);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const e = detail.data;
  const priced = e?.lines.some((l) => l.rate !== null);
  const deletable = e && !e.billId && e.type !== "returned" && e.type !== "sold" && !e.lines.some((l) => l.billed) && !(e.type === "transfer_out" && e.receivedOn);

  async function remove() {
    setBusy(true);
    try {
      await api(`${projectBase(companyId, projectId)}/material-entries/${entryId}`, { method: "DELETE" });
      await invalidate();
      toast.success("Entry deleted");
      setConfirm(false);
      onClose();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Drawer
      open={!!entryId}
      onClose={onClose}
      title={e ? `${MATERIAL_ENTRY_LABELS[e.type]}${e.number ? ` · ${e.number}` : ""}` : "Entry"}
      description={e ? formatDate(e.date) : undefined}
      footer={
        canEdit &&
        deletable && (
          <Button variant="outline-danger" onClick={() => setConfirm(true)}>
            <Trash2 className="h-4 w-4" /> Delete
          </Button>
        )
      }
    >
      {detail.isLoading ? (
        <Spinner />
      ) : detail.error ? (
        <ErrorState error={detail.error} onRetry={() => detail.refetch()} />
      ) : e ? (
        <div className="space-y-4 text-sm">
          <dl className="grid grid-cols-2 gap-x-4 gap-y-3">
            {e.party && <Item label="Party" value={e.party.name} />}
            {e.toProject && <Item label="To project" value={e.toProject.name} />}
            {e.fromProject && <Item label="From project" value={e.fromProject.name} />}
            {e.task && <Item label="Task" value={e.task.name} />}
            {(e.machine || e.equipment) && <Item label="Equipment" value={e.machine ? `${e.machine.name} (${e.machine.code})` : e.equipment!} />}
            {e.workOrder && <Item label="Issued to" value={`${e.workOrder.party} · ${e.workOrder.number}`} />}
            {e.deliveryChallan && <Item label="Delivery challan" value={e.deliveryChallan} />}
            {e.vehicleNo && <Item label="Vehicle no." value={e.vehicleNo} />}
            {e.eWayBillNo && <Item label="E-way bill no." value={e.eWayBillNo} />}
            {e.reference && <Item label="Reference" value={e.reference} />}
            {e.costCode && <Item label="Cost code" value={`${e.costCode.code} ${e.costCode.name}`} />}
            {e.type === "transfer_out" && <Item label="Status" value={e.receivedOn ? `Received on ${formatDate(e.receivedOn)}` : "In transit"} />}
            <Item label="Entered by" value={e.createdByName ?? "—"} />
          </dl>
          <table className="w-full">
            <thead>
              <tr className="border-b border-line text-left text-xs text-muted">
                <th className="py-2 font-medium">Material</th>
                <th className="py-2 text-right font-medium">Quantity</th>
                {priced && <th className="py-2 text-right font-medium">Amount</th>}
              </tr>
            </thead>
            <tbody>
              {e.lines.map((l) => (
                <tr key={l.id} className="border-b border-line last:border-0">
                  <td className="py-2">
                    {l.material.name}
                    {l.order && <span className="block text-xs text-muted">Ordered on {l.order.number}</span>}
                    {l.request && <span className="block text-xs text-muted">Against {l.request.number}</span>}
                    {l.specs && <span className="block text-xs text-muted">{l.specs}</span>}
                    {l.billed && <Badge tone="green">Billed</Badge>}
                  </td>
                  <td className="py-2 text-right">
                    {fmtQty(l.quantity)} {l.material.unit}
                    {l.defectQty > 0 && <span className="block text-xs text-amber-700">{fmtQty(l.defectQty)} defective</span>}
                  </td>
                  {priced && (
                    <td className="py-2 text-right">
                      {l.amount !== null ? formatINR(l.amount, true) : "—"}
                      {l.rate !== null && (
                        <span className="block text-xs text-muted">
                          @ {formatINR(l.rate, true)}
                          {l.gstRate ? ` + ${l.gstRate}% GST` : ""}
                        </span>
                      )}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
          {e.notes && <p className="rounded-md bg-surface px-3 py-2 text-muted">“{e.notes}”</p>}
          {e.attachments.length > 0 && <AttachmentList files={e.attachments} />}
          {e.billId && <p className="text-xs text-muted">Received through a purchase bill; delete the bill to remove it.</p>}
        </div>
      ) : null}
      <ConfirmDialog
        open={confirm}
        onClose={() => setConfirm(false)}
        onConfirm={remove}
        loading={busy}
        danger
        title="Delete this entry?"
        confirmLabel="Delete"
        message="Stock is worked out again without it. A transfer's money entry is removed too."
      />
    </Drawer>
  );
}

function Item({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-xs text-muted">{label}</dt>
      <dd className="text-text">{value}</dd>
    </div>
  );
}
