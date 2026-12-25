"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Trash2 } from "lucide-react";
import { DELAY_CATEGORIES, DELAY_CATEGORY_LABELS, DELAY_KIND_LABELS, DELAY_KINDS } from "@offsite/shared";
import { api } from "@/lib/api";
import { useCompanyId, usePermission } from "@/lib/company";
import { formatDate } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Field, Input, Select, Textarea } from "@/components/ui/form";
import { ConfirmDialog } from "@/components/ui/overlay";
import { Badge } from "@/components/ui/misc";
import { useApiErrors } from "@/features/materials/form-bits";
import { AttachmentList, AttachmentPicker, type FileDto } from "@/features/site/attachments";
import { tasksBase, todayIso, useInvalidateTasks, type TaskDelay } from "./api";

const blank = () => ({ kind: "delay", category: "", date: todayIso(), days: "1", reason: "" });

/** Delays that happened and risks seen coming, each with its cause. */
export function DelayLog({ projectId, taskId, rows }: { projectId: string; taskId: string; rows: TaskDelay[] }) {
  const companyId = useCompanyId();
  const canEdit = usePermission("project", "edit");
  const canDelete = usePermission("project", "delete");
  const invalidate = useInvalidateTasks(projectId);
  const { get, fail, clear } = useApiErrors();
  const [form, setForm] = useState<ReturnType<typeof blank> | null>(null);
  const [files, setFiles] = useState<FileDto[]>([]);
  const [removing, setRemoving] = useState<TaskDelay | null>(null);
  const [busy, setBusy] = useState(false);
  const url = `${tasksBase(companyId, projectId)}/${taskId}/delays`;
  const set = (patch: Partial<ReturnType<typeof blank>>) => setForm((f) => f && { ...f, ...patch });

  async function run(work: () => Promise<unknown>, done: string) {
    setBusy(true);
    try {
      await work();
      await invalidate();
      toast.success(done);
      setForm(null);
      setFiles([]);
      setRemoving(null);
      clear();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      {canEdit && !form && (
        <Button variant="secondary" size="sm" onClick={() => setForm(blank())}>
          Log a delay or risk
        </Button>
      )}
      {form && (
        <form
          className="grid grid-cols-2 gap-4 rounded-lg border border-line bg-surface/50 p-4"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            void run(() => api(url, { method: "POST", body: { ...form, attachmentIds: files.map((f) => f.id) } }), "Logged");
          }}
        >
          <Field label="Type">
            {(p) => (
              <Select {...p} value={form.kind} onChange={(e) => set({ kind: e.target.value })}>
                {DELAY_KINDS.map((k) => (
                  <option key={k} value={k}>
                    {DELAY_KIND_LABELS[k]}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label="Cause" required error={get("category")}>
            {(p) => (
              <Select {...p} value={form.category} onChange={(e) => set({ category: e.target.value })}>
                <option value="">Pick a cause</option>
                {DELAY_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {DELAY_CATEGORY_LABELS[c]}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label="Date" required error={get("date")}>
            {(p) => <Input {...p} type="date" max={todayIso()} value={form.date} onChange={(e) => set({ date: e.target.value })} />}
          </Field>
          <Field label={form.kind === "delay" ? "Days lost" : "Days that could be lost"} required error={get("days")}>
            {(p) => <Input {...p} type="number" min={0} value={form.days} onChange={(e) => set({ days: e.target.value })} />}
          </Field>
          <Field label="What happened" required error={get("reason")} className="col-span-2">
            {(p) => <Textarea {...p} rows={2} value={form.reason} onChange={(e) => set({ reason: e.target.value })} />}
          </Field>
          <div className="col-span-2 flex flex-wrap items-end justify-between gap-2">
            <AttachmentPicker companyId={companyId} projectId={projectId} value={files} onChange={setFiles} label="Photos" max={5} />
            <span className="flex gap-2">
              <Button type="button" variant="secondary" onClick={() => setForm(null)}>
                Cancel
              </Button>
              <Button type="submit" loading={busy}>
                Save
              </Button>
            </span>
          </div>
        </form>
      )}
      {!rows.length ? (
        !form && <p className="text-sm text-muted">No delays or risks logged.</p>
      ) : (
        <ul className="divide-y divide-line">
          {rows.map((d) => (
            <li key={d.id} className="flex gap-3 py-3 text-sm">
              <div className="min-w-0 flex-1">
                <p className="flex flex-wrap items-center gap-2">
                  <Badge tone={d.kind === "delay" ? "red" : "amber"}>{DELAY_KIND_LABELS[d.kind]}</Badge>
                  <span className="font-medium">{DELAY_CATEGORY_LABELS[d.category]}</span>
                  <span className="text-muted">
                    {d.days} {d.days === 1 ? "day" : "days"}
                  </span>
                </p>
                <p className="mt-1 whitespace-pre-wrap">{d.reason}</p>
                <p className="mt-0.5 text-xs text-muted">
                  {formatDate(d.date)} · {d.createdByName}
                </p>
                {d.attachments.length > 0 && (
                  <div className="mt-2">
                    <AttachmentList files={d.attachments} size="sm" />
                  </div>
                )}
              </div>
              {(canDelete || d.isMine) && (
                <Button variant="ghost" size="icon" onClick={() => setRemoving(d)} aria-label="Remove entry">
                  <Trash2 className="h-4 w-4" />
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      <ConfirmDialog
        open={!!removing}
        onClose={() => setRemoving(null)}
        onConfirm={() => run(() => api(`${url}/${removing!.id}`, { method: "DELETE" }), "Entry removed")}
        loading={busy}
        danger
        title="Remove this entry?"
        confirmLabel="Remove"
        message={removing?.reason}
      />
    </div>
  );
}
