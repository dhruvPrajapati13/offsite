"use client";

import { useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import type { BoqDetail, BoqItemView } from "@offsite/shared";
import { api } from "@/lib/api";
import { useCompanyId, usePermission } from "@/lib/company";
import { formatDate } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/form";
import { ProgressBar, Spinner } from "@/components/ui/misc";
import { Drawer } from "@/components/ui/overlay";
import { SearchSelect } from "@/components/ui/search-select";
import { useApiErrors } from "@/features/materials/form-bits";
import { useTasks } from "@/features/tasks/api";
import { boqBase, useInvalidateBoq, useMeasurements } from "./api";
import { fmtQty, str, today } from "./bits";

/** Where an item's work done comes from: the tasks that carry it out, or quantities measured on site. */
export function WorkDrawer({ projectId, boq, item, onClose }: { projectId: string; boq: BoqDetail; item: BoqItemView; onClose: () => void }) {
  const canEdit = usePermission("boq", "edit");
  const [mode, setMode] = useState<"tasks" | "measure">(item.measured ? "measure" : "tasks");
  return (
    <Drawer open onClose={onClose} title="Work done" description={item.name} width="max-w-xl">
      <div className="space-y-6 text-sm">
        <dl className="grid grid-cols-3 gap-3 rounded-lg bg-surface px-4 py-3">
          {[["BOQ", item.quantity], ["Done", item.doneQty], ["Billed", item.billedQty]].map(([label, n]) => (
            <div key={label}>
              <dt className="text-xs text-muted">{label}</dt>
              <dd className="num font-semibold">{fmtQty(n as number)} {item.unit}</dd>
            </div>
          ))}
        </dl>
        <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Work done comes from">
          {(["tasks", "measure"] as const).map((m) => (
            <label key={m} className={`flex items-center gap-2 rounded-lg px-3 py-2 ring-1 ring-inset ${mode === m ? "bg-brand-50 text-brand-700 ring-brand-300" : "ring-line"} ${(m === "tasks" ? item.measured : item.links.length > 0) ? "opacity-50" : "cursor-pointer"}`}>
              <input type="radio" name="work-from" className="accent-brand-600" checked={mode === m} disabled={m === "tasks" ? item.measured : item.links.length > 0} onChange={() => setMode(m)} />
              {m === "tasks" ? "Follow tasks" : "Measure on site"}
            </label>
          ))}
        </div>
        {mode === "tasks" ? <TaskLinks projectId={projectId} boqId={boq.id} item={item} canEdit={canEdit} onClose={onClose} /> : <Measurements projectId={projectId} boqId={boq.id} item={item} canEdit={canEdit} />}
      </div>
    </Drawer>
  );
}

function TaskLinks({ projectId, boqId, item, canEdit, onClose }: { projectId: string; boqId: string; item: BoqItemView; canEdit: boolean; onClose: () => void }) {
  const companyId = useCompanyId();
  const invalidate = useInvalidateBoq();
  const err = useApiErrors();
  const tasks = useTasks(projectId);
  const [saving, setSaving] = useState(false);
  const [links, setLinks] = useState(item.links.map((l) => ({ taskId: l.taskId, quantity: str(l.quantity) })));
  const byId = new Map(tasks.data?.tasks.map((t) => [t.id, t]) ?? []);
  const given = links.reduce((s, l) => s + (Number(l.quantity) || 0), 0);
  const left = Math.round((item.quantity - given) * 1000) / 1000;

  async function save() {
    setSaving(true);
    try {
      await api(`${boqBase(companyId, projectId)}/${boqId}/items/${item.id}/tasks`, { method: "PUT", body: { links } });
      await invalidate();
      toast.success("Tasks linked");
      onClose();
    } catch (e) {
      err.fail(e);
    } finally {
      setSaving(false);
    }
  }

  if (tasks.isLoading) return <Spinner />;
  return (
    <div className="space-y-3">
      <p className="text-muted">Give each task its part of the quantity. As progress is recorded on the task, the same share of the item counts as done.</p>
      {links.map((l, i) => (
        <div key={i} className="grid items-start gap-2 phone:grid-cols-[1fr_auto] md:grid-cols-[1fr_110px_auto]">
          <div className="min-w-0 space-y-1 phone:col-span-2">
            <SearchSelect
              aria-label={`Task ${i + 1}`}
              value={l.taskId}
              disabled={!canEdit}
              placeholder="Pick a task"
              searchPlaceholder="Search tasks"
              options={(tasks.data?.tasks ?? []).filter((t) => t.id === l.taskId || !links.some((x) => x.taskId === t.id)).map((t) => ({ value: t.id, label: t.name, hint: t.isGroup ? "Group" : undefined }))}
              onChange={(taskId) => setLinks((ls) => ls.map((x, k) => (k === i ? { ...x, taskId } : x)))}
            />
            {byId.get(l.taskId) && <ProgressBar value={byId.get(l.taskId)!.progress} />}
          </div>
          <Input aria-label={`Quantity for task ${i + 1}`} inputMode="decimal" value={l.quantity} disabled={!canEdit} onChange={(e) => setLinks((ls) => ls.map((x, k) => (k === i ? { ...x, quantity: e.target.value } : x)))} />
          {canEdit && <Button variant="ghost" size="icon" className="mt-1" aria-label="Remove task" onClick={() => setLinks((ls) => ls.filter((_, k) => k !== i))}><Trash2 className="h-4 w-4" /></Button>}
        </div>
      ))}
      {!links.length && <p className="rounded-lg border border-dashed border-line-strong px-4 py-5 text-center text-muted">No task carries out this item yet.</p>}
      {err.get("links") && <p className="text-xs text-red-600">{err.get("links")}</p>}
      {canEdit && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Button variant="secondary" size="sm" onClick={() => setLinks((ls) => [...ls, { taskId: "", quantity: left > 0 ? str(left) : "" }])}><Plus className="h-3.5 w-3.5" /> Add task</Button>
          <span className={left < 0 ? "text-xs text-red-600" : "text-xs text-muted"}>{fmtQty(Math.abs(left))} {item.unit} {left < 0 ? "too much" : "not given to a task"}</span>
          <Button size="sm" onClick={save} loading={saving} disabled={links.some((l) => !l.taskId)}>Save tasks</Button>
        </div>
      )}
    </div>
  );
}

function Measurements({ projectId, boqId, item, canEdit }: { projectId: string; boqId: string; item: BoqItemView; canEdit: boolean }) {
  const companyId = useCompanyId();
  const invalidate = useInvalidateBoq();
  const err = useApiErrors();
  const list = useMeasurements(projectId, boqId, item.id);
  const [v, setV] = useState({ date: today(), quantity: "", note: "" });
  const [saving, setSaving] = useState(false);
  const url = `${boqBase(companyId, projectId)}/${boqId}/items/${item.id}/measurements`;

  async function run(work: () => Promise<unknown>, done: string) {
    setSaving(true);
    try {
      await work();
      await invalidate();
      err.clear();
      toast.success(done);
      setV((x) => ({ ...x, quantity: "", note: "" }));
    } catch (e) {
      err.fail(e);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-4">
      {canEdit && (
        <form
          className="grid grid-cols-2 gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            void run(() => api(url, { method: "POST", body: v }), "Measurement recorded");
          }}
        >
          <Field label="Date" required error={err.get("date")}>{(p) => <Input {...p} type="date" max={today()} value={v.date} onChange={(e) => setV((x) => ({ ...x, date: e.target.value }))} />}</Field>
          <Field label={`Quantity done (${item.unit})`} required error={err.get("quantity")}>{(p) => <Input {...p} inputMode="decimal" value={v.quantity} onChange={(e) => setV((x) => ({ ...x, quantity: e.target.value }))} />}</Field>
          <Field label="Note" error={err.get("note")} className="col-span-2">{(p) => <Input {...p} value={v.note} placeholder="Ground floor, grid A to D" onChange={(e) => setV((x) => ({ ...x, note: e.target.value }))} />}</Field>
          <div className="col-span-2 flex justify-end"><Button type="submit" size="sm" loading={saving} disabled={!v.quantity}>Record</Button></div>
        </form>
      )}
      {list.isLoading ? <Spinner /> : !list.data?.length ? (
        <p className="text-muted">Nothing measured yet.</p>
      ) : (
        <ul className="divide-y divide-line rounded-lg border border-line">
          {list.data.map((m) => (
            <li key={m.id} className="flex items-center gap-3 px-3 py-2.5">
              <span className="min-w-0 flex-1">
                <span className="num font-medium">{fmtQty(m.quantity)} {item.unit}</span>
                <span className="block text-xs text-muted">{formatDate(m.date)}{m.by ? ` · ${m.by}` : ""}{m.note ? ` · ${m.note}` : ""}</span>
              </span>
              {canEdit && <Button variant="ghost" size="icon" aria-label="Delete measurement" disabled={saving} onClick={() => void run(() => api(`${url}/${m.id}`, { method: "DELETE" }), "Measurement deleted")}><Trash2 className="h-4 w-4" /></Button>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
