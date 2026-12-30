"use client";

import { useMemo, useState } from "react";
import { toast } from "sonner";
import { CalendarDays, PackagePlus, Search } from "lucide-react";
import { api } from "@/lib/api";
import { useCompanyId, usePermission } from "@/lib/company";
import { formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input, Textarea } from "@/components/ui/form";
import { Dialog, Drawer } from "@/components/ui/overlay";
import { Badge } from "@/components/ui/misc";
import { AttachmentPicker, type FileDto } from "@/features/site/attachments";
import { SearchSelect } from "@/components/ui/search-select";
import { EquipmentSelect } from "@/features/equipment/equipment-select";
import { useWorkOrders } from "@/features/orders/api";
import { useTasks } from "@/features/tasks/api";
import { fmtQty, projectBase, todayIso, useInvalidateMaterials, useProjectMaterials, type MaterialView } from "./api";
import { LineCard, OptionalField, QtyInput, toNum, useApiErrors } from "./form-bits";
import { MaterialPickerDrawer } from "./material-picker";

interface Line {
  material: MaterialView;
  quantity: string;
}

/** "Used entry" or "Material wastage": takes material out of stock, a used entry optionally tagged to a task. */
export function UsageFormDrawer(props: { open: boolean; onClose: () => void; projectId: string; type: "used" | "wastage"; initial?: MaterialView[] }) {
  return props.open ? <UsageForm {...props} /> : null;
}

function UsageForm({ open, onClose, projectId, type, initial = [] }: Parameters<typeof UsageFormDrawer>[0]) {
  const companyId = useCompanyId();
  const invalidate = useInvalidateMaterials();
  const err = useApiErrors();
  const stockList = useProjectMaterials(projectId);
  const stock = useMemo(() => new Map((stockList.data?.groups ?? []).flatMap((g) => g.items.map((i) => [i.material.id, i.stock] as const))), [stockList.data]);
  const tasks = useTasks(projectId);
  const [date, setDate] = useState(todayIso());
  const [lines, setLines] = useState<Line[]>(initial.map((m) => ({ material: m, quantity: "" })));
  const [taskId, setTaskId] = useState<string | null>(null);
  const [equipmentId, setEquipment] = useState<string | null>(null);
  const [workOrderId, setWorkOrder] = useState<string | null>(null);
  const canTag = usePermission("equipment");
  const canIssue = usePermission("subcontracts");
  const workOrders = useWorkOrders(projectId, canIssue && type === "used");
  const openOrders = (workOrders.data ?? []).filter((o) => o.status === "open" && o.approvalStatus === "approved");
  const [notes, setNotes] = useState("");
  const [files, setFiles] = useState<FileDto[]>([]);
  const [picking, setPicking] = useState(false);
  const [pickingTask, setPickingTask] = useState(false);
  const [saving, setSaving] = useState(false);
  const used = type === "used";
  const task = tasks.data?.tasks.find((t) => t.id === taskId);

  async function save() {
    setSaving(true);
    try {
      await api(`${projectBase(companyId, projectId)}/material-entries/usage`, {
        method: "POST",
        body: {
          type,
          date,
          taskId: used ? taskId : null,
          equipmentId: used ? equipmentId || null : null,
          workOrderId: used ? workOrderId || null : null,
          notes: notes.trim() || null,
          lines: lines.map((l) => ({ materialId: l.material.id, quantity: toNum(l.quantity) })),
          attachmentIds: files.map((f) => f.id),
        },
      });
      await invalidate();
      toast.success(used ? "Used entry saved" : "Wastage saved");
      onClose();
    } catch (e) {
      err.fail(e);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Drawer
      open={open}
      onClose={onClose}
      title={used ? "Used entry" : "Material wastage"}
      description={used ? "Material consumed at site; stock goes down." : "Damaged or wasted material; stock goes down."}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={save} loading={saving} disabled={!lines.length}>
            Save
          </Button>
        </>
      }
    >
      <div className="space-y-5">
        <div className="flex items-center justify-between">
          <Badge tone="red">{used ? "Used" : "Wastage"}</Badge>
          <div className="relative w-44">
            <CalendarDays className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-muted phone:hidden" aria-hidden />
            <Input type="date" className="pl-9 phone:pl-3" value={date} onChange={(e) => setDate(e.target.value)} aria-label="Date" />
          </div>
        </div>

        {!lines.length ? (
          <button
            type="button"
            onClick={() => setPicking(true)}
            className="flex w-full items-center justify-center gap-2 rounded-lg bg-brand-50 py-4 text-sm font-medium text-brand-700 hover:bg-brand-100"
          >
            <PackagePlus className="h-4 w-4" /> Add material
          </button>
        ) : (
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold">Material ({lines.length})</h3>
              <button type="button" className="text-[13px] font-medium text-brand-600 hover:underline" onClick={() => setPicking(true)}>
                + Add material
              </button>
            </div>
            {lines.map((l, i) => {
              const inStock = stock.get(l.material.id) ?? 0;
              const after = inStock - toNum(l.quantity);
              return (
                <LineCard key={l.material.id} title={l.material.name} onRemove={() => setLines((ls) => ls.filter((_, k) => k !== i))}>
                  <QtyInput
                    value={l.quantity}
                    onChange={(v) => setLines((ls) => ls.map((x, k) => (k === i ? { ...x, quantity: v } : x)))}
                    unit={l.material.unit}
                    error={err.get(`lines.${i}.quantity`)}
                    autoFocus={i === lines.length - 1}
                  />
                  <p className={cn("mt-1 text-right text-xs", after < 0 ? "text-red-600" : "text-muted")}>
                    {fmtQty(after < 0 ? inStock : after)} {l.material.unit} {after < 0 ? "in stock" : "left in stock"}
                  </p>
                </LineCard>
              );
            })}
          </div>
        )}

        {used && (
          <div className="space-y-3">
            {task ? (
              <LineCard title="Tagged task" onRemove={() => setTaskId(null)}>
                <button type="button" className="w-full rounded-md border border-line px-3 py-2 text-left text-sm hover:bg-surface" onClick={() => setPickingTask(true)}>
                  {task.name}
                </button>
              </LineCard>
            ) : (
              <div className="flex justify-end">
                <button type="button" className="text-[13px] font-medium text-brand-600 hover:underline" onClick={() => setPickingTask(true)}>
                  + Tag task
                </button>
              </div>
            )}
            {err.get("taskId") && <p className="text-xs text-red-600">{err.get("taskId")}</p>}
            {canTag && (
              <div className="flex justify-end">
                <OptionalField label="Used by equipment (fuel, oil)" shown={equipmentId !== null} onShow={() => setEquipment("")} onHide={() => setEquipment(null)}>
                  <EquipmentSelect aria-label="Equipment" value={equipmentId ?? ""} onChange={setEquipment} projectId={projectId} aria-invalid={!!err.get("equipmentId")} />
                </OptionalField>
              </div>
            )}
            {err.get("equipmentId") && <p className="text-xs text-red-600">{err.get("equipmentId")}</p>}
            {openOrders.length > 0 && (
              <div className="flex justify-end">
                <OptionalField label="Issued to a subcontractor" shown={workOrderId !== null} onShow={() => setWorkOrder("")} onHide={() => setWorkOrder(null)}>
                  <SearchSelect
                    aria-label="Work order"
                    aria-invalid={!!err.get("workOrderId")}
                    value={workOrderId ?? ""}
                    onChange={setWorkOrder}
                    placeholder="Select the work order"
                    options={openOrders.map((o) => ({ value: o.id, label: `${o.number} · ${o.title}`, hint: o.party.name }))}
                  />
                </OptionalField>
              </div>
            )}
            {err.get("workOrderId") && <p className="text-xs text-red-600">{err.get("workOrderId")}</p>}
          </div>
        )}

        <Textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Note (optional)" aria-label="Note" />
        <AttachmentPicker companyId={companyId} projectId={projectId} value={files} onChange={setFiles} label="Upload" />
      </div>
      <MaterialPickerDrawer
        open={picking}
        onClose={() => setPicking(false)}
        mode="stock"
        projectId={projectId}
        selectedIds={lines.map((l) => l.material.id)}
        onPick={(picked) => setLines((ls) => [...ls, ...picked.map((p) => ({ material: p.material, quantity: "" }))])}
      />
      <TaskPicker
        open={pickingTask}
        onClose={() => setPickingTask(false)}
        tasks={(tasks.data?.tasks ?? []).filter((t) => !t.isGroup)}
        onPick={(id) => {
          setTaskId(id);
          setPickingTask(false);
        }}
      />
    </Drawer>
  );
}

function TaskPicker({ open, onClose, tasks, onPick }: { open: boolean; onClose: () => void; tasks: { id: string; name: string; startDate: string }[]; onPick: (id: string) => void }) {
  const [search, setSearch] = useState("");
  const shown = tasks.filter((t) => t.name.toLowerCase().includes(search.trim().toLowerCase()));
  return (
    <Dialog open={open} onClose={onClose} title="Select task">
      <div className="space-y-3 text-text">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-muted" aria-hidden />
          <Input className="pl-9" placeholder="Search task…" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search task" autoFocus />
        </div>
        <ul className="max-h-80 space-y-0.5 overflow-y-auto">
          {shown.map((t, i) => (
            <li key={t.id}>
              <button type="button" onClick={() => onPick(t.id)} className="flex w-full items-center justify-between gap-3 rounded-md px-2 py-2 text-left text-sm hover:bg-surface">
                <span>
                  <span className="mr-2 text-muted">{i + 1}.</span>
                  {t.name}
                </span>
                <span className="shrink-0 text-xs text-muted">{formatDate(t.startDate)}</span>
              </button>
            </li>
          ))}
          {!shown.length && <li className="py-6 text-center text-sm text-muted">No tasks found</li>}
        </ul>
      </div>
    </Dialog>
  );
}
