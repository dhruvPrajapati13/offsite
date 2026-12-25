"use client";

import { useState } from "react";
import { useFieldArray, useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { toast } from "sonner";
import { Plus, X } from "lucide-react";
import { DEPENDENCY_LABELS, DEPENDENCY_TYPES, earliestStart, endAfter, MAX_TASK_LEVELS, taskSchema, workingDuration, type TaskInput } from "@offsite/shared";
import { api } from "@/lib/api";
import { useCompanyId } from "@/lib/company";
import { formatDate } from "@/lib/format";
import { handleFormError } from "@/lib/forms";
import { Button } from "@/components/ui/button";
import { Field, Input, Select } from "@/components/ui/form";
import { Drawer } from "@/components/ui/overlay";
import { useProjectAssignees } from "@/features/projects/api";
import { calendarOf, tasksBase, todayIso, useInvalidateTasks, type Task, type TaskList } from "./api";

interface Props {
  open: boolean;
  onClose: () => void;
  projectId: string;
  list: TaskList | undefined;
  task?: Task;
  /** Pre-selected group for "Add sub-task". */
  parentId?: string;
}

export function TaskFormDrawer(props: Props) {
  return props.open ? <TaskForm {...props} /> : null;
}

const indent = (t: Task) => `${"\u2003".repeat(t.level - 1)}${t.name}`;

function TaskForm({ open, onClose, projectId, list, task, parentId }: Props) {
  const companyId = useCompanyId();
  const invalidate = useInvalidateTasks(projectId);
  const assignees = useProjectAssignees(projectId);
  const team = assignees.data ?? [];
  const tasks = list?.tasks ?? [];
  const calendar = calendarOf(list);
  const parent = tasks.find((t) => t.id === (task?.parentId ?? parentId));
  const form = useForm<TaskInput>({
    resolver: zodResolver(taskSchema) as never,
    defaultValues: {
      name: task?.name ?? "",
      parentId: task?.parentId ?? parentId ?? "",
      startDate: task?.startDate ?? parent?.startDate ?? todayIso(),
      endDate: task?.endDate ?? parent?.endDate ?? todayIso(),
      unit: task?.unit ?? "%",
      plannedQty: task ? String(task.plannedQty) : "100",
      assigneeId: task?.assignee?.id ?? "",
      dependencies: task?.dependencies.map(({ taskId, type, offsetDays }) => ({ taskId, type, offsetDays })) ?? [],
    },
  });
  const { errors, isSubmitting } = form.formState;
  const r = form.register;
  const links = useFieldArray({ control: form.control, name: "dependencies" });
  const [unit, startDate, endDate, chosen] = useWatch({ control: form.control, name: ["unit", "startDate", "endDate", "dependencies"] });
  const [typedDays, setTypedDays] = useState<string | null>(null);

  const isGroup = !!task?.isGroup;
  // A task can't go inside itself or what's in it, and groups go MAX_TASK_LEVELS deep.
  const inside = new Set<string>();
  if (task) for (const t of tasks) if (t.id === task.id || (t.parentId && inside.has(t.parentId))) inside.add(t.id);
  const groupOptions = tasks.filter((t) => !inside.has(t.id) && t.level < MAX_TASK_LEVELS && t.status !== "cancelled" && (t.isGroup || t.doneQty === 0));
  const linkOptions = tasks.filter((t) => !inside.has(t.id));

  const start = String(startDate ?? "");
  const end = String(endDate ?? "");
  const valid = !!start && !!end && end >= start;
  const days = typedDays ?? (valid ? String(workingDuration(start, end, calendar)) : "");
  const setDays = (v: string) => {
    setTypedDays(v);
    if (start && /^\d{1,4}$/.test(v) && Number(v) > 0) form.setValue("endDate", endAfter(start, Number(v), calendar), { shouldValidate: true });
  };
  // Moving the start keeps the working days, as a planner expects.
  const setStart = (v: string) => {
    const keep = Number(days);
    form.setValue("startDate", v, { shouldValidate: true });
    if (v && keep > 0) form.setValue("endDate", endAfter(v, keep, calendar), { shouldValidate: true });
    setTypedDays(null);
  };

  const earliest = (chosen ?? [])
    .flatMap((c) => {
      const before = tasks.find((t) => t.id === c.taskId);
      return before && before.status !== "cancelled" ? [earliestStart({ type: c.type ?? "fs", offsetDays: Math.min(365, Math.max(0, Number(c.offsetDays) || 0)) }, before, calendar)] : [];
    })
    .sort()
    .at(-1);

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
      <form onSubmit={onSubmit} className="grid grid-cols-6 gap-4" noValidate>
        <Field label="Task name" required error={errors.name?.message} className="col-span-6">
          {(p) => <Input {...p} placeholder="e.g. Footing concrete" {...r("name")} />}
        </Field>
        <Field label="Group" error={errors.parentId?.message} className="col-span-6" hint="Put this task inside another, e.g. Substructure.">
          {(p) => (
            <Select {...p} {...r("parentId")}>
              <option value="">None (top level)</option>
              {groupOptions.map((t) => (
                <option key={t.id} value={t.id}>
                  {indent(t)}
                </option>
              ))}
            </Select>
          )}
        </Field>
        {isGroup ? (
          <p className="col-span-6 rounded-md bg-surface px-3 py-2 text-xs text-muted">
            A group&apos;s dates, progress and status come from its sub-tasks. Record progress on the sub-tasks.
          </p>
        ) : (
          <>
            <Field label="Start date" required error={errors.startDate?.message} className="col-span-3 sm:col-span-2">
              {(p) => <Input {...p} type="date" value={start} onChange={(e) => setStart(e.target.value)} />}
            </Field>
            <Field label="Working days" className="col-span-3 sm:col-span-2">
              {(p) => <Input {...p} inputMode="numeric" value={days} onChange={(e) => setDays(e.target.value)} onBlur={() => setTypedDays(null)} />}
            </Field>
            <Field label="End date" required error={errors.endDate?.message} className="col-span-6 sm:col-span-2">
              {(p) => (
                <Input
                  {...p}
                  type="date"
                  min={start}
                  value={end}
                  onChange={(e) => {
                    setTypedDays(null);
                    form.setValue("endDate", e.target.value, { shouldValidate: true });
                  }}
                />
              )}
            </Field>
            <Field label="Unit" required error={errors.unit?.message} hint="Use % to track progress in percent" className="col-span-3">
              {(p) => <Input {...p} list="task-units" placeholder="%" {...r("unit")} />}
            </Field>
            <Field label={`Planned quantity${unit ? ` (${unit})` : ""}`} required error={errors.plannedQty?.message} className="col-span-3">
              {(p) => <Input {...p} inputMode="decimal" {...r("plannedQty")} />}
            </Field>
            <datalist id="task-units">
              {["%", "cum", "sqm", "sqft", "rmt", "kg", "MT", "nos", "bags"].map((u) => (
                <option key={u} value={u} />
              ))}
            </datalist>
          </>
        )}
        <Field label="Assigned to" error={errors.assigneeId?.message} className="col-span-6">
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

        <fieldset className="col-span-6 space-y-2">
          <legend className="text-[13px] font-medium">Waits for</legend>
          {links.fields.map((f, i) => (
            <div key={f.id} className="rounded-lg border border-line p-3">
              <div className="flex items-start gap-2">
                <div className="min-w-0 flex-1">
                  <Select aria-label="Task to wait for" aria-invalid={!!errors.dependencies?.[i]?.taskId} {...r(`dependencies.${i}.taskId`)}>
                    <option value="">Pick a task</option>
                    {linkOptions.map((t) => (
                      <option key={t.id} value={t.id}>
                        {indent(t)}
                      </option>
                    ))}
                  </Select>
                </div>
                <Button type="button" variant="ghost" size="icon" onClick={() => links.remove(i)} aria-label="Remove link">
                  <X className="h-4 w-4" />
                </Button>
              </div>
              <div className="mt-2 grid grid-cols-2 gap-2">
                <Select aria-label="Kind of link" {...r(`dependencies.${i}.type`)}>
                  {DEPENDENCY_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {DEPENDENCY_LABELS[t]}
                    </option>
                  ))}
                </Select>
                <label className="flex items-center gap-2 text-xs text-muted">
                  <Input type="number" min={0} max={365} aria-label="Working days between" className="w-20" {...r(`dependencies.${i}.offsetDays`)} />
                  working days later
                </label>
              </div>
              {(errors.dependencies?.[i]?.taskId ?? errors.dependencies?.[i]?.offsetDays) && (
                <p className="mt-1 text-xs text-red-600">{errors.dependencies[i]?.taskId?.message ?? errors.dependencies[i]?.offsetDays?.message}</p>
              )}
            </div>
          ))}
          {(errors.dependencies?.message ?? errors.dependencies?.root?.message) && <p className="text-xs text-red-600">{errors.dependencies.message ?? errors.dependencies.root?.message}</p>}
          <button
            type="button"
            onClick={() => links.append({ taskId: "", type: "fs", offsetDays: 0 })}
            disabled={!linkOptions.length}
            className="inline-flex items-center gap-1 text-[13px] font-medium text-brand-600 hover:underline disabled:text-muted disabled:no-underline"
          >
            <Plus className="h-3.5 w-3.5" /> Add a task to wait for
          </button>
          {earliest && !isGroup && start < earliest && !task?.actualStart && (
            <p className="flex flex-wrap items-center gap-x-2 rounded-md bg-amber-50 px-3 py-2 text-xs text-amber-900">
              These links allow a start from {formatDate(earliest)}.
              <button type="button" className="font-medium underline" onClick={() => setStart(earliest)}>
                Start then
              </button>
            </p>
          )}
        </fieldset>
        <button type="submit" hidden />
      </form>
    </Drawer>
  );
}
