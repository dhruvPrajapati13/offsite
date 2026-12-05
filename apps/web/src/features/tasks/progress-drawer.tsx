"use client";

import { useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { toast } from "sonner";
import { Trash2 } from "lucide-react";
import { taskProgressSchema, type TaskProgressInput } from "@offsite/shared";
import { api } from "@/lib/api";
import { useCompanyId, usePermission } from "@/lib/company";
import { formatDate } from "@/lib/format";
import { handleFormError } from "@/lib/forms";
import { Button } from "@/components/ui/button";
import { Field, Input, Textarea } from "@/components/ui/form";
import { ConfirmDialog, Drawer } from "@/components/ui/overlay";
import { ErrorState, ProgressBar, Spinner } from "@/components/ui/misc";
import { AttachmentList, AttachmentPicker, type FileDto } from "@/features/site/attachments";
import { qty, tasksBase, todayIso, useInvalidateTasks, useTaskProgress, type ProgressEntry, type Task } from "./api";

/** Record work done on a task (with photos) and see its progress history. */
export function ProgressDrawer({ projectId, task, onClose }: { projectId: string; task: Task | null; onClose: () => void }) {
  return (
    <Drawer open={!!task} onClose={onClose} title={task ? `Progress · ${task.name}` : "Progress"} width="max-w-lg">
      {task && <ProgressBody key={task.id} projectId={projectId} task={task} />}
    </Drawer>
  );
}

function ProgressBody({ projectId, task }: { projectId: string; task: Task }) {
  const canEdit = usePermission("project", "edit");
  const canDelete = usePermission("project", "delete");
  const entries = useTaskProgress(projectId, task.id);
  const remaining = Math.max(0, task.plannedQty - task.doneQty);

  return (
    <div className="space-y-6">
      <div className="rounded-lg border border-line p-4">
        <div className="flex items-center justify-between text-sm">
          <span className="text-muted">Done so far</span>
          <span className="num font-medium">
            {qty(task.doneQty)} / {qty(task.plannedQty)} {task.unit}
          </span>
        </div>
        <div className="mt-2">
          <ProgressBar value={task.progress} />
        </div>
        <p className="mt-2 text-xs text-muted">
          {formatDate(task.startDate)} – {formatDate(task.endDate)} · {remaining > 0 ? `${qty(remaining)} ${task.unit} remaining` : "Planned quantity reached"}
        </p>
      </div>

      {canEdit && <ProgressForm projectId={projectId} task={task} remaining={remaining} />}

      <section>
        <h3 className="text-sm font-semibold">History</h3>
        {entries.isLoading ? (
          <Spinner label="Loading entries" />
        ) : entries.error ? (
          <ErrorState error={entries.error} onRetry={() => entries.refetch()} />
        ) : !entries.data?.length ? (
          <p className="mt-2 text-sm text-muted">No progress recorded yet.</p>
        ) : (
          <ul className="mt-3 divide-y divide-line">
            {entries.data.map((e) => (
              <EntryRow key={e.id} projectId={projectId} task={task} entry={e} canDelete={canDelete || e.isMine} />
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function ProgressForm({ projectId, task, remaining }: { projectId: string; task: Task; remaining: number }) {
  const companyId = useCompanyId();
  const invalidate = useInvalidateTasks(projectId);
  const [files, setFiles] = useState<FileDto[]>([]);
  const defaults: TaskProgressInput = { date: todayIso(), quantity: "", note: "" };
  const form = useForm({ resolver: zodResolver(taskProgressSchema), defaultValues: defaults });
  const { errors, isSubmitting } = form.formState;
  const r = form.register;

  const onSubmit = form.handleSubmit(async () => {
    try {
      await api(`${tasksBase(companyId, projectId)}/${task.id}/progress`, {
        method: "POST",
        body: { ...form.getValues(), attachmentIds: files.map((f) => f.id) },
      });
      await invalidate();
      toast.success("Progress recorded");
      form.reset(defaults);
      setFiles([]);
    } catch (err) {
      handleFormError(err, form.setError);
    }
  });

  return (
    <form onSubmit={onSubmit} className="grid grid-cols-2 gap-4 rounded-lg border border-line bg-surface/50 p-4" noValidate>
      <Field label="Date" required error={errors.date?.message}>
        {(p) => <Input {...p} type="date" max={todayIso()} {...r("date")} />}
      </Field>
      <Field label={`Quantity done (${task.unit})`} required error={errors.quantity?.message} hint={remaining > 0 ? `${qty(remaining)} remaining` : undefined}>
        {(p) => <Input {...p} inputMode="decimal" placeholder="0" {...r("quantity")} />}
      </Field>
      <Field label="Note" error={errors.note?.message} className="col-span-2">
        {(p) => <Textarea {...p} rows={2} placeholder="What was done, any issues" {...r("note")} />}
      </Field>
      <div className="col-span-2 flex flex-wrap items-end justify-between gap-2">
        <AttachmentPicker companyId={companyId} projectId={projectId} value={files} onChange={setFiles} label="Site photos" accept="image/*,application/pdf" />
        <Button type="submit" loading={isSubmitting}>
          Record progress
        </Button>
      </div>
    </form>
  );
}

function EntryRow({ projectId, task, entry, canDelete }: { projectId: string; task: Task; entry: ProgressEntry; canDelete: boolean }) {
  const companyId = useCompanyId();
  const invalidate = useInvalidateTasks(projectId);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);

  async function remove() {
    setBusy(true);
    try {
      await api(`${tasksBase(companyId, projectId)}/${task.id}/progress/${entry.id}`, { method: "DELETE" });
      await invalidate();
      toast.success("Entry removed");
      setConfirm(false);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <li className="flex gap-3 py-3">
      <div className="min-w-0 flex-1">
        <p className="text-sm">
          <span className="num font-medium">
            +{qty(entry.quantity)} {task.unit}
          </span>
          <span className="text-muted"> · {formatDate(entry.date)}</span>
        </p>
        <p className="text-xs text-muted">by {entry.createdByName}</p>
        {entry.note && <p className="mt-1 whitespace-pre-wrap text-sm">{entry.note}</p>}
        {entry.attachments.length > 0 && (
          <div className="mt-2">
            <AttachmentList files={entry.attachments} size="sm" />
          </div>
        )}
      </div>
      {canDelete && (
        <Button variant="ghost" size="icon" onClick={() => setConfirm(true)} aria-label="Remove entry">
          <Trash2 className="h-4 w-4" />
        </Button>
      )}
      <ConfirmDialog
        open={confirm}
        onClose={() => setConfirm(false)}
        onConfirm={remove}
        loading={busy}
        danger
        title="Remove this entry?"
        confirmLabel="Remove"
        message={`${qty(entry.quantity)} ${task.unit} will be taken off the task's progress.`}
      />
    </li>
  );
}
