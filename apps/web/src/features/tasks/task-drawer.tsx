"use client";

import { useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { toast } from "sonner";
import { Plus, Trash2 } from "lucide-react";
import { taskProgressSchema, type TaskProgressInput, type TaskStatus } from "@offsite/shared";
import { api } from "@/lib/api";
import { useCompanyId, usePermission } from "@/lib/company";
import { formatDate } from "@/lib/format";
import { handleFormError } from "@/lib/forms";
import { Button } from "@/components/ui/button";
import { Field, Input, Textarea } from "@/components/ui/form";
import { ConfirmDialog, Drawer } from "@/components/ui/overlay";
import { Badge, ErrorState, ProgressBar, Spinner, segItem, segTrack } from "@/components/ui/misc";
import { HistoryPanel } from "@/features/audit/history";
import { AttachmentList, AttachmentPicker, type FileDto } from "@/features/site/attachments";
import { TaskTodos } from "@/features/todos/task-todos";
import { linkText, qty, statusMeta, tasksBase, todayIso, useInvalidateTasks, useTaskDetail, useTaskProgress, type ProgressEntry, type Task } from "./api";
import { DelayLog } from "./delays";
import { TaskResources } from "./resources";

type Tab = "progress" | "resources" | "delays" | "todos";

interface Props {
  projectId: string;
  task: Task | null;
  onClose: () => void;
  onEdit: (t: Task) => void;
  onStatus: (t: Task, initial?: TaskStatus) => void;
}

/** One task: its dates and status, progress entries, resources, delays and to-dos. */
export function TaskDrawer({ task, onClose, ...rest }: Props) {
  return (
    <Drawer open={!!task} onClose={onClose} title={task?.name ?? "Task"} width="max-w-2xl">
      {task && <TaskBody key={task.id} task={task} {...rest} />}
    </Drawer>
  );
}

function TaskBody({ projectId, task, onEdit, onStatus }: Omit<Props, "onClose" | "task"> & { task: Task }) {
  const canEdit = usePermission("project", "edit");
  const [tab, setTab] = useState<Tab>(task.isGroup ? "delays" : "progress");
  const detail = useTaskDetail(projectId, task.id);
  const meta = statusMeta(task.status);
  const left = Math.max(0, task.plannedQty - task.doneQty);
  const delays = detail.data?.delays.length ?? 0;

  const tabs: [Tab, string][] = [
    ...(task.isGroup ? [] : ([["progress", "Progress"], ["resources", "Resources"]] as [Tab, string][])),
    ["delays", delays ? `Delays (${delays})` : "Delays"],
    ["todos", task.openTodos ? `To-dos (${task.openTodos})` : "To-dos"],
  ];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone={meta.tone}>{meta.label}</Badge>
        {task.delayDays > 0 && <Badge tone="red">{task.delayDays} {task.delayDays === 1 ? "day" : "days"} late</Badge>}
        {canEdit && (
          <span className="ml-auto flex gap-2">
            {!task.isGroup && (
              <Button variant={task.readyToComplete ? "primary" : "secondary"} size="sm" onClick={() => onStatus(task)}>
                {task.readyToComplete ? "Mark completed" : task.status === "not_started" ? "Start" : "Change status"}
              </Button>
            )}
            <Button variant="secondary" size="sm" onClick={() => onEdit(task)}>
              Edit
            </Button>
          </span>
        )}
      </div>

      <div className="rounded-lg border border-line p-4">
        <div className="flex items-center justify-between text-sm">
          <span className="text-muted">Work done</span>
          {!task.isGroup && (
            <span className="num font-medium">
              {qty(task.doneQty)} / {qty(task.plannedQty)} {task.unit}
            </span>
          )}
        </div>
        <div className="mt-2">
          <ProgressBar value={task.progress} />
        </div>
        <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3 text-sm">
          <Item label="Planned">
            {formatDate(task.startDate)} – {formatDate(task.endDate)}
            <span className="block text-xs text-muted">{task.workingDays} working {task.workingDays === 1 ? "day" : "days"}</span>
          </Item>
          <Item label="Actual">
            {task.actualStart ? `${formatDate(task.actualStart)} – ${task.actualEnd ? formatDate(task.actualEnd) : "…"}` : "Not started"}
            {task.forecastEnd && <span className="block text-xs text-muted">At this pace, done by {formatDate(task.forecastEnd)}</span>}
          </Item>
          <Item label="Assigned to">{task.assignee?.name ?? "Unassigned"}</Item>
          {task.baseline && (
            <Item label="Against the baseline">
              {task.baseline.slipDays > 0 ? `${task.baseline.slipDays} days later` : task.baseline.slipDays < 0 ? `${-task.baseline.slipDays} days earlier` : "On the baseline"}
              <span className="block text-xs text-muted">Was to end {formatDate(task.baseline.endDate)}</span>
            </Item>
          )}
          {task.dependencies.length > 0 && (
            <Item label="Can start" wide>
              {task.dependencies.map((d) => (
                <span key={d.taskId} className="block">{linkText(d)}</span>
              ))}
              {task.dependencyConflict && <span className="block text-xs text-amber-800">Planned before {formatDate(task.earliestStart)}, the first day this allows</span>}
            </Item>
          )}
          {!!detail.data?.waitedOnBy.length && <Item label="Waiting for this" wide>{detail.data.waitedOnBy.map((d) => d.name).join(", ")}</Item>}
          {!!detail.data?.boqItems.length && (
            <Item label="BOQ items" wide>
              {detail.data.boqItems.map((b) => (
                <span key={b.id} className="block">
                  {b.name} <span className="text-muted">· {qty(b.quantity)} {b.unit}</span>
                </span>
              ))}
            </Item>
          )}
        </dl>
      </div>

      <div className={segTrack} role="tablist" aria-label="Task sections">
        {tabs.map(([key, label]) => (
          <button key={key} role="tab" aria-selected={tab === key} onClick={() => setTab(key)} className={segItem(tab === key)}>
            {label}
          </button>
        ))}
      </div>

      {tab === "progress" && <ProgressTab projectId={projectId} task={task} left={left} onReady={() => onStatus(task, "completed")} onStatus={() => onStatus(task, "ongoing")} />}
      {tab === "todos" && <TaskTodos projectId={projectId} task={task} />}
      {(tab === "resources" || tab === "delays") &&
        (detail.isLoading ? (
          <Spinner label="Loading" />
        ) : detail.error || !detail.data ? (
          <ErrorState error={detail.error} onRetry={() => detail.refetch()} />
        ) : tab === "resources" ? (
          <TaskResources projectId={projectId} task={task} rows={detail.data.resources} />
        ) : (
          <DelayLog projectId={projectId} taskId={task.id} rows={detail.data.delays} />
        ))}
      <HistoryPanel recordId={task.id} />
    </div>
  );
}

function Item({ label, wide, children }: { label: string; wide?: boolean; children: React.ReactNode }) {
  return (
    <div className={wide ? "col-span-2" : undefined}>
      <dt className="text-xs text-muted">{label}</dt>
      <dd className="mt-0.5">{children}</dd>
    </div>
  );
}

const PAUSED: Partial<Record<TaskStatus, string>> = { on_hold: "This task is on hold.", cancelled: "This task is cancelled.", completed: "This task is completed." };

function ProgressTab({ projectId, task, left, onReady, onStatus }: { projectId: string; task: Task; left: number; onReady: () => void; onStatus: () => void }) {
  const canEdit = usePermission("project", "edit");
  const canDelete = usePermission("project", "delete");
  const entries = useTaskProgress(projectId, task.id);
  const paused = PAUSED[task.status];
  return (
    <div className="space-y-5">
      {canEdit &&
        (paused ? (
          <p className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line bg-surface/50 px-4 py-3 text-sm">
            {paused}
            <button type="button" onClick={onStatus} className="font-medium text-brand-700 hover:underline">
              Change it to Ongoing
            </button>
          </p>
        ) : (
          <ProgressForm projectId={projectId} task={task} left={left} onReady={onReady} />
        ))}
      <section>
        <h3 className="text-sm font-semibold">Entries</h3>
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

function ProgressForm({ projectId, task, left, onReady }: { projectId: string; task: Task; left: number; onReady: () => void }) {
  const companyId = useCompanyId();
  const invalidate = useInvalidateTasks(projectId);
  const [files, setFiles] = useState<FileDto[]>([]);
  const defaults: TaskProgressInput = { date: todayIso(), quantity: "", note: "" };
  const form = useForm({ resolver: zodResolver(taskProgressSchema), defaultValues: defaults });
  const { errors, isSubmitting } = form.formState;
  const r = form.register;

  const onSubmit = form.handleSubmit(async () => {
    try {
      const res = await api<{ readyToComplete: boolean }>(`${tasksBase(companyId, projectId)}/${task.id}/progress`, {
        method: "POST",
        body: { ...form.getValues(), attachmentIds: files.map((f) => f.id) },
      });
      await invalidate();
      toast.success("Progress recorded");
      form.reset(defaults);
      setFiles([]);
      if (res.readyToComplete) onReady();
    } catch (err) {
      handleFormError(err, form.setError);
    }
  });

  return (
    <form onSubmit={onSubmit} className="grid grid-cols-2 gap-4 rounded-lg border border-line bg-surface/50 p-4" noValidate>
      <Field label="Date" required error={errors.date?.message}>
        {(p) => <Input {...p} type="date" max={todayIso()} {...r("date")} />}
      </Field>
      <div>
        <Field label={`Quantity done (${task.unit})`} required error={errors.quantity?.message}>
          {(p) => <Input {...p} inputMode="decimal" placeholder="0" {...r("quantity")} />}
        </Field>
        {left > 0 && (
          <button type="button" className="mt-1 text-xs font-medium text-brand-700 hover:underline" onClick={() => form.setValue("quantity", String(left), { shouldValidate: true })}>
            All {qty(left)} {task.unit} left
          </button>
        )}
      </div>
      <Field label="Note" error={errors.note?.message} className="col-span-2">
        {(p) => <Textarea {...p} rows={2} placeholder="What was done, any issues" {...r("note")} />}
      </Field>
      <div className="col-span-2 flex flex-wrap items-end justify-between gap-2">
        <AttachmentPicker companyId={companyId} projectId={projectId} value={files} onChange={setFiles} label="Site photos" accept="image/*,application/pdf" />
        <Button type="submit" loading={isSubmitting}>
          <Plus className="h-4 w-4" /> Record progress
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
        message={`${qty(entry.quantity)} ${task.unit} will be taken off the task's progress.${task.status === "completed" ? " The task goes back to Ongoing." : ""}`}
      />
    </li>
  );
}
