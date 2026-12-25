"use client";

import { useState } from "react";
import { toast } from "sonner";
import { TASK_STATUS_LABELS, TASK_STATUSES, type TaskStatus } from "@offsite/shared";
import { api } from "@/lib/api";
import { useCompanyId } from "@/lib/company";
import { Button } from "@/components/ui/button";
import { Field, Input, Select, Textarea } from "@/components/ui/form";
import { Dialog } from "@/components/ui/overlay";
import { useApiErrors } from "@/features/materials/form-bits";
import { qty, tasksBase, todayIso, useInvalidateTasks, type Task } from "./api";

const EFFECT: Record<TaskStatus, string> = {
  not_started: "The actual dates are cleared.",
  ongoing: "Work is under way.",
  on_hold: "Work is paused. Progress is kept, and none can be added until it is Ongoing again.",
  needs_revision: "Flags the work to be redone or corrected. The person it’s assigned to is told.",
  cancelled: "The task no longer counts in the project’s progress. Work already recorded is kept.",
  completed: "All planned work is done.",
};

/** Changes a task's status, asking for the actual date where one goes with it. */
export function StatusDialog({ projectId, task, initial, onClose }: { projectId: string; task: Task; initial?: TaskStatus; onClose: () => void }) {
  const companyId = useCompanyId();
  const invalidate = useInvalidateTasks(projectId);
  const { get, fail } = useApiErrors();
  const [status, setStatus] = useState<TaskStatus>(initial ?? (task.status === "not_started" ? "ongoing" : task.readyToComplete ? "completed" : task.status));
  const [date, setDate] = useState(todayIso());
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);
  const asksDate = status === "completed" || (status === "ongoing" && !task.actualStart);
  const left = Math.max(0, task.plannedQty - task.doneQty);
  const blocked =
    status === "completed" && left > 0
      ? `${qty(left)} ${task.unit} of the plan is left. Record it as progress, or lower the planned quantity.`
      : status === "not_started" && task.doneQty > 0
        ? "Progress is recorded on this task. Remove those entries first."
        : null;

  async function save() {
    setBusy(true);
    try {
      await api(`${tasksBase(companyId, projectId)}/${task.id}/status`, { method: "POST", version: task.version, body: { status, date: asksDate ? date : null, comment } });
      await invalidate();
      toast.success(`${task.name}: ${TASK_STATUS_LABELS[status].toLowerCase()}`);
      onClose();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={initial === "completed" ? "All planned work is done" : "Change status"}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {initial === "completed" ? "Not yet" : "Cancel"}
          </Button>
          <Button onClick={save} loading={busy} disabled={!!blocked || (status === task.status && !asksDate)}>
            {status === "completed" ? "Mark completed" : "Save"}
          </Button>
        </>
      }
    >
      <div className="space-y-4 text-text">
        <p className="font-medium">{task.name}</p>
        <Field label="Status" error={get("status")} hint={blocked ? undefined : EFFECT[status]}>
          {(p) => (
            <Select {...p} value={status} onChange={(e) => setStatus(e.target.value as TaskStatus)}>
              {TASK_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {TASK_STATUS_LABELS[s]}
                </option>
              ))}
            </Select>
          )}
        </Field>
        {blocked && <p className="rounded-md bg-amber-50 px-3 py-2 text-xs text-amber-900">{blocked}</p>}
        {asksDate && !blocked && (
          <Field label={status === "completed" ? "Actual end date" : "Actual start date"} required error={get("date")}>
            {(p) => <Input {...p} type="date" max={todayIso()} value={date} onChange={(e) => setDate(e.target.value)} />}
          </Field>
        )}
        {!blocked && (
          <Field label="Comment" error={get("comment")}>
            {(p) => <Textarea {...p} rows={2} value={comment} onChange={(e) => setComment(e.target.value)} />}
          </Field>
        )}
      </div>
    </Dialog>
  );
}
