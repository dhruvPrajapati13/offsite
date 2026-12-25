"use client";

import { useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { toast } from "sonner";
import { taskSchema, type TaskInput } from "@offsite/shared";
import { api } from "@/lib/api";
import { useCompanyId } from "@/lib/company";
import { handleFormError } from "@/lib/forms";
import { Button } from "@/components/ui/button";
import { Field, Input, Select } from "@/components/ui/form";
import { Drawer } from "@/components/ui/overlay";
import { useProjectAssignees } from "@/features/projects/api";
import { tasksBase, todayIso, useInvalidateTasks, type Task } from "./api";

interface Props {
  open: boolean;
  onClose: () => void;
  projectId: string;
  tasks: Task[];
  task?: Task;
  /** Pre-selected group for "Add sub-task". */
  parentId?: string;
}

export function TaskFormDrawer(props: Props) {
  return props.open ? <TaskForm {...props} /> : null;
}

function TaskForm({ open, onClose, projectId, tasks, task, parentId }: Props) {
  const companyId = useCompanyId();
  const invalidate = useInvalidateTasks(projectId);
  const assignees = useProjectAssignees(projectId);
  const team = assignees.data ?? [];
  const parent = tasks.find((t) => t.id === (task?.parentId ?? parentId));
  const form = useForm({
    resolver: zodResolver(taskSchema),
    defaultValues: {
      name: task?.name ?? "",
      parentId: task?.parentId ?? parentId ?? "",
      startDate: task?.startDate ?? parent?.startDate ?? todayIso(),
      endDate: task?.endDate ?? parent?.endDate ?? todayIso(),
      unit: task?.unit ?? "%",
      plannedQty: task ? String(task.plannedQty) : "100",
      assigneeId: task?.assignee?.id ?? "",
      dependsOnId: task?.dependsOn?.id ?? "",
    } satisfies TaskInput,
  });
  const { errors, isSubmitting } = form.formState;
  const r = form.register;
  const unit = useWatch({ control: form.control, name: "unit" });

  // Groups are one level deep: only top-level tasks can hold sub-tasks, and a task with sub-tasks stays top-level.
  const groupOptions = tasks.filter((t) => !t.parentId && t.id !== task?.id && (t.isGroup || t.doneQty === 0));
  const isGroup = !!task?.isGroup;
  const dependencyOptions = tasks.filter((t) => t.id !== task?.id);

  const onSubmit = form.handleSubmit(async () => {
    // Raw values keep dates as YYYY-MM-DD, which the API expects.
    const values = form.getValues();
    try {
      await api(task ? `${tasksBase(companyId, projectId)}/${task.id}` : tasksBase(companyId, projectId), {
        method: task ? "PATCH" : "POST",
        version: task?.version,
        body: values,
      });
      await invalidate();
      toast.success(task ? "Task updated" : "Task added");
      onClose();
    } catch (err) {
      handleFormError(err, form.setError);
    }
  });

  return (
    <Drawer
      open={open}
      onClose={onClose}
      title={task ? "Edit task" : parentId ? "New sub-task" : "New task"}
      description={task ? task.name : parent ? `In ${parent.name}` : "Plan a piece of work with dates and a quantity to track."}
      width="max-w-lg"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={onSubmit} loading={isSubmitting}>
            {task ? "Save changes" : "Add task"}
          </Button>
        </>
      }
    >
      <form onSubmit={onSubmit} className="grid grid-cols-2 gap-4" noValidate>
        <Field label="Task name" required error={errors.name?.message} className="col-span-2">
          {(p) => <Input {...p} placeholder="e.g. Footing concrete" {...r("name")} />}
        </Field>
        <Field
          label="Group"
          error={errors.parentId?.message}
          className="col-span-2"
          hint={isGroup ? "This task has sub-tasks, so it stays at the top level." : "Put this task inside a group, e.g. Substructure."}
        >
          {(p) => (
            <Select {...p} {...r("parentId")} disabled={isGroup}>
              <option value="">None (top level)</option>
              {groupOptions.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label="Start date" required error={errors.startDate?.message}>
          {(p) => <Input {...p} type="date" {...r("startDate")} />}
        </Field>
        <Field label="End date" required error={errors.endDate?.message}>
          {(p) => <Input {...p} type="date" {...r("endDate")} />}
        </Field>
        {isGroup ? (
          <p className="col-span-2 rounded-md bg-surface px-3 py-2 text-xs text-muted">
            A group&apos;s dates and progress come from its sub-tasks. Record progress on the sub-tasks.
          </p>
        ) : (
          <>
            <Field label="Unit" required error={errors.unit?.message} hint="Use % to track progress in percent">
              {(p) => <Input {...p} list="task-units" placeholder="%" {...r("unit")} />}
            </Field>
            <Field label={`Planned quantity${unit ? ` (${unit})` : ""}`} required error={errors.plannedQty?.message}>
              {(p) => <Input {...p} inputMode="decimal" {...r("plannedQty")} />}
            </Field>
            <datalist id="task-units">
              {["%", "cum", "sqm", "sqft", "rmt", "kg", "MT", "nos", "bags"].map((u) => (
                <option key={u} value={u} />
              ))}
            </datalist>
          </>
        )}
        <Field label="Assigned to" error={errors.assigneeId?.message} className="col-span-2">
          {(p) => (
            <Select {...p} {...r("assigneeId")}>
              <option value="">Unassigned</option>
              {task?.assignee && !team.some((m) => m.memberId === task.assignee!.id) && <option value={task.assignee.id}>{task.assignee.name}</option>}
              {team.map((m) => (
                <option key={m.memberId} value={m.memberId}>
                  {m.name} · {m.roleName}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label="Starts after" error={errors.dependsOnId?.message} className="col-span-2" hint="This task should begin once the selected task finishes.">
          {(p) => (
            <Select {...p} {...r("dependsOnId")}>
              <option value="">No dependency</option>
              {dependencyOptions.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.parentId ? "  – " : ""}
                  {t.name}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <button type="submit" hidden />
      </form>
    </Drawer>
  );
}
