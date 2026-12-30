"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Plus, X } from "lucide-react";
import { api } from "@/lib/api";
import { useCompanyId, usePermission } from "@/lib/company";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/form";
import { SearchSelect } from "@/components/ui/search-select";
import { fmtQty, useMaterialLibrary } from "@/features/materials/api";
import { toNum, useApiErrors } from "@/features/materials/form-bits";
import { tasksBase, useInvalidateTasks, type Task, type TaskResource } from "./api";

interface Line {
  kind: "material" | "labour";
  materialId: string;
  trade: string;
  quantity: string;
}

/** Material and labour planned for the whole task, what the work done so far should have used, and what it did use. */
export function TaskResources({ projectId, task, rows }: { projectId: string; task: Task; rows: TaskResource[] }) {
  const canEdit = usePermission("project", "edit");
  const [editing, setEditing] = useState(false);
  if (editing) return <Editor projectId={projectId} task={task} rows={rows} onClose={() => setEditing(false)} />;
  return (
    <div className="space-y-4">
      {rows.length > 0 ? (
        <div className="overflow-x-auto rounded-lg border border-line">
          <table className="card-table w-full text-sm">
            <thead>
              <tr className="border-b border-line text-left text-xs text-muted">
                <th className="px-3 py-2 font-medium">Resource</th>
                <th className="px-3 py-2 text-right font-medium">Planned</th>
                <th className="px-3 py-2 text-right font-medium">Expected by now</th>
                <th className="px-3 py-2 text-right font-medium">Used</th>
                <th className="px-3 py-2 text-right font-medium">Difference</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id ?? `${r.kind}-${r.name}`} className="border-b border-line last:border-0">
                  <td data-cell="title" className="px-3 py-2">
                    {r.name}
                    <span className="block text-xs text-muted">
                      {r.unit}
                      {!r.id && " · not planned"}
                    </span>
                  </td>
                  <td data-cell={r.id ? "meta" : undefined} data-before="Planned" className="num px-3 py-2 text-right">{r.id ? fmtQty(r.planned) : "—"}</td>
                  <td data-cell={r.id ? "meta" : undefined} data-before="Expected by now" className="num px-3 py-2 text-right">{r.id ? fmtQty(r.expected) : "—"}</td>
                  <td data-cell="amount" data-after="used" className="num px-3 py-2 text-right">{fmtQty(r.actual)}</td>
                  <td data-cell={r.actual ? "status" : undefined} className={cn("num px-3 py-2 text-right font-medium", r.actual > 0 && (r.variance < 0 ? "text-red-700" : r.variance > 0 && "text-emerald-700"))}>
                    {!r.actual ? "—" : r.variance === 0 ? "As expected" : `${fmtQty(Math.abs(r.variance))} ${r.variance < 0 ? "over" : "saved"}`}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="text-sm text-muted">Nothing planned yet. Plan material and labour to compare them with what the work uses.</p>
      )}
      {canEdit && (
        <Button variant="secondary" size="sm" onClick={() => setEditing(true)}>
          {rows.some((r) => r.id) ? "Edit plan" : "Plan resources"}
        </Button>
      )}
      <p className="text-xs text-muted">Material used comes from Used entries for this task. Man-days come from attendance marked against it.</p>
    </div>
  );
}

function Editor({ projectId, task, rows, onClose }: { projectId: string; task: Task; rows: TaskResource[]; onClose: () => void }) {
  const companyId = useCompanyId();
  const invalidate = useInvalidateTasks(projectId);
  const library = useMaterialLibrary();
  const { get, fail } = useApiErrors();
  const [lines, setLines] = useState<Line[]>(() => rows.filter((r) => r.id).map((r) => ({ kind: r.kind, materialId: r.materialId ?? "", trade: r.trade ?? "", quantity: String(r.planned) })));
  const [busy, setBusy] = useState(false);
  const materials = library.data ?? [];
  const set = (i: number, patch: Partial<Line>) => setLines((l) => l.map((x, j) => (j === i ? { ...x, ...patch } : x)));

  async function save() {
    setBusy(true);
    try {
      await api(`${tasksBase(companyId, projectId)}/${task.id}/resources`, { method: "PUT", body: { resources: lines.map((l) => ({ ...l, quantity: toNum(l.quantity) })) } });
      await invalidate();
      toast.success("Plan saved");
      onClose();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-3">
      <p className="text-xs text-muted">Enter what the whole task needs, not a day or a percent of it.</p>
      {lines.map((l, i) => {
        const unit = l.kind === "labour" ? "man-days" : materials.find((m) => m.id === l.materialId)?.unit ?? "";
        const problem = get(`resources.${i}.materialId`) ?? get(`resources.${i}.trade`) ?? get(`resources.${i}.quantity`);
        return (
          <div key={i}>
            <div className="flex items-center gap-2 phone:flex-wrap">
              <div className="min-w-0 flex-1 phone:basis-full">
                {l.kind === "material" ? (
                  <SearchSelect
                    aria-label="Material"
                    value={l.materialId}
                    onChange={(materialId) => set(i, { materialId })}
                    placeholder="Pick a material"
                    options={materials.map((m) => ({ value: m.id, label: m.name, hint: m.unit }))}
                  />
                ) : (
                  <Input aria-label="Trade" list="resource-trades" placeholder="Any worker, or a trade" value={l.trade} onChange={(e) => set(i, { trade: e.target.value })} />
                )}
              </div>
              <Input aria-label={`Quantity${unit ? ` in ${unit}` : ""}`} inputMode="decimal" className="w-20 text-right phone:w-0 phone:grow" value={l.quantity} onChange={(e) => set(i, { quantity: e.target.value })} />
              <span className="w-16 truncate text-xs text-muted">{unit}</span>
              <Button variant="ghost" size="icon" onClick={() => setLines((x) => x.filter((_, j) => j !== i))} aria-label="Remove">
                <X className="h-4 w-4" />
              </Button>
            </div>
            {problem && <p className="mt-1 text-xs text-red-600">{problem}</p>}
          </div>
        );
      })}
      <datalist id="resource-trades">
        {["Mason", "Helper", "Carpenter", "Bar bender", "Painter", "Plumber", "Electrician", "Tiler"].map((t) => (
          <option key={t} value={t} />
        ))}
      </datalist>
      <div className="flex gap-4">
        {(["material", "labour"] as const).map((kind) => (
          <button key={kind} type="button" onClick={() => setLines((l) => [...l, { kind, materialId: "", trade: "", quantity: "" }])} className="inline-flex items-center gap-1 text-[13px] font-medium text-brand-600 hover:underline">
            <Plus className="h-3.5 w-3.5" /> Add {kind}
          </button>
        ))}
      </div>
      <div className="flex justify-end gap-2 border-t border-line pt-3">
        <Button variant="secondary" onClick={onClose}>
          Cancel
        </Button>
        <Button onClick={save} loading={busy}>
          Save plan
        </Button>
      </div>
    </div>
  );
}
