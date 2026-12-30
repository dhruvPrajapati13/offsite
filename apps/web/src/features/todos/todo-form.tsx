"use client";

import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { PRIORITIES, PRIORITY_LABELS, REPEAT_KINDS, REPEAT_LABELS, sixMonthsAfter, WEEKDAY_SHORT, type RepeatKind } from "@offsite/shared";
import { api } from "@/lib/api";
import { useCompanyId } from "@/lib/company";
import { formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Checkbox, Field, Input, Select, Textarea } from "@/components/ui/form";
import { Drawer } from "@/components/ui/overlay";
import { SearchSelect } from "@/components/ui/search-select";
import { useApiErrors } from "@/features/materials/form-bits";
import { AttachmentList, AttachmentPicker, type FileDto } from "@/features/site/attachments";
import { useProjectAssignees } from "@/features/projects/api";
import { todayIso, useTasks } from "@/features/tasks/api";
import { todosBase, useInvalidateTodos, useTodoTypes, type TodoDetail } from "./api";

interface Props {
  open: boolean;
  onClose: () => void;
  projectId: string;
  todo?: TodoDetail;
  /** Pre-selected task when added from a task. */
  taskId?: string;
  onSaved?: (t: TodoDetail | null) => void;
}

/** Create or edit a to-do. Mounts fresh on each open. */
export function TodoFormDrawer(props: Props) {
  return props.open ? <TodoForm {...props} /> : null;
}

function TodoForm({ open, onClose, projectId, todo, taskId, onSaved }: Props) {
  const companyId = useCompanyId();
  const qc = useQueryClient();
  const invalidate = useInvalidateTodos(projectId);
  const { get, fail, clear } = useApiErrors();
  const team = useProjectAssignees(projectId).data ?? [];
  const tasks = useTasks(projectId);
  const types = useTodoTypes();
  const [files, setFiles] = useState<FileDto[]>([]);
  const [busy, setBusy] = useState(false);
  const [newType, setNewType] = useState<string | null>(null);
  const [f, setF] = useState({
    title: todo?.title ?? "",
    description: todo?.description ?? "",
    assigneeId: todo?.assignee?.id ?? "",
    taskId: todo ? todo.task?.id ?? "" : taskId ?? "",
    typeId: todo?.type?.id ?? "",
    dueDate: todo?.dueDate ?? "",
    dueTime: todo?.dueTime ?? "",
    priority: todo?.priority ?? "medium",
    isPrivate: todo?.isPrivate ?? false,
  });
  const [repeats, setRepeats] = useState(!!todo?.repeat);
  const [repeat, setRepeat] = useState<{ kind: RepeatKind; days: number[]; until: string }>(todo?.repeat ?? { kind: "daily", days: [], until: "" });
  const set = (patch: Partial<typeof f>) => setF((v) => ({ ...v, ...patch }));
  const first = f.dueDate || todayIso();
  const until = repeat.until || sixMonthsAfter(first);
  // Keep a removed or unlisted current assignee selectable so editing doesn't silently drop them.
  const missing = todo?.assignee && !team.some((m) => m.memberId === todo.assignee!.id) ? todo.assignee : null;

  async function save() {
    setBusy(true);
    try {
      let typeId = f.typeId;
      if (newType?.trim()) {
        typeId = (await api<{ id: string }>(`/companies/${companyId}/todo-types`, { method: "POST", body: { name: newType } })).id;
        await qc.invalidateQueries({ queryKey: ["todo-types", companyId] });
        setNewType(null);
        set({ typeId });
      }
      const saved = await api<TodoDetail | null>(todo ? `${todosBase(companyId, projectId)}/${todo.id}` : todosBase(companyId, projectId), {
        method: todo ? "PATCH" : "POST",
        version: todo?.version,
        body: { ...f, typeId, dueTime: f.dueDate ? f.dueTime : "", repeat: repeats ? { ...repeat, until } : null, attachmentIds: files.map((x) => x.id) },
      });
      await invalidate();
      toast.success(todo ? "To-do updated" : "To-do added");
      onSaved?.(saved);
      onClose();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Drawer
      open={open}
      onClose={onClose}
      title={todo ? "Edit to-do" : "New to-do"}
      description={todo?.repeat ? "It repeats. Later ones copy the latest one." : undefined}
      width="max-w-lg"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={save} loading={busy}>
            {todo ? "Save changes" : "Add to-do"}
          </Button>
        </>
      }
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
        onChange={clear}
        className="grid grid-cols-2 gap-4"
        noValidate
      >
        <Field label="What needs doing" required error={get("title")} className="col-span-2">
          {(p) => <Input {...p} placeholder="e.g. Fix crack in column C4" value={f.title} onChange={(e) => set({ title: e.target.value })} />}
        </Field>
        <Field label="Details" error={get("description")} className="col-span-2">
          {(p) => <Textarea {...p} rows={2} value={f.description} onChange={(e) => set({ description: e.target.value })} />}
        </Field>
        <Field label="Assign to" error={get("assigneeId")} className="col-span-2">
          {(p) => (
            <Select {...p} value={f.assigneeId} onChange={(e) => set({ assigneeId: e.target.value })}>
              <option value="">Unassigned</option>
              {missing && <option value={missing.id}>{missing.name}</option>}
              {team.map((m) => (
                <option key={m.memberId} value={m.memberId}>
                  {m.name} · {m.roleName}
                </option>
              ))}
            </Select>
          )}
        </Field>
        {(!todo || todo.isMine) && (
          <div className="col-span-2">
            <Checkbox label="Private" description="Only you and the person it’s assigned to can see it. Admins can’t." checked={f.isPrivate} onChange={(e) => set({ isPrivate: e.target.checked })} />
            {get("isPrivate") && <p className="mt-1 text-xs text-red-600">{get("isPrivate")}</p>}
          </div>
        )}
        <Field label={repeats ? "First due date" : "Due date"} required={repeats} error={get("dueDate")}>
          {(p) => <Input {...p} type="date" value={f.dueDate} onChange={(e) => set({ dueDate: e.target.value })} />}
        </Field>
        <Field label="Due time" error={get("dueTime")}>
          {(p) => <Input {...p} type="time" disabled={!f.dueDate} value={f.dueDate ? f.dueTime : ""} onChange={(e) => set({ dueTime: e.target.value })} />}
        </Field>

        <div className="col-span-2 space-y-3 rounded-lg border border-line p-3">
          <Checkbox label="Repeat" checked={repeats} onChange={(e) => setRepeats(e.target.checked)} />
          {repeats && (
            <>
              <Field label="How often">
                {(p) => (
                  <Select {...p} value={repeat.kind} onChange={(e) => setRepeat((r) => ({ ...r, kind: e.target.value as RepeatKind, days: [] }))}>
                    {REPEAT_KINDS.map((k) => (
                      <option key={k} value={k}>
                        {REPEAT_LABELS[k]}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
              {repeat.kind !== "daily" && (
                <div>
                  <div className={cn("grid gap-1", "grid-cols-7")} role="group" aria-label={REPEAT_LABELS[repeat.kind]}>
                    {(repeat.kind === "weekdays" ? WEEKDAY_SHORT.map((label, value) => ({ label: label as string, value })) : Array.from({ length: 31 }, (_, i) => ({ label: String(i + 1), value: i + 1 }))).map(({ label, value }) => {
                      const on = repeat.days.includes(value);
                      return (
                        <button
                          key={value}
                          type="button"
                          aria-pressed={on}
                          onClick={() => {
                            clear();
                            setRepeat((r) => ({ ...r, days: on ? r.days.filter((d) => d !== value) : [...r.days, value] }));
                          }}
                          className={cn("num h-8 rounded-md border text-xs phone:h-10", on ? "border-brand-600 bg-brand-600 text-white" : "border-line bg-white text-muted hover:bg-surface")}
                        >
                          {label}
                        </button>
                      );
                    })}
                  </div>
                  {repeat.kind === "month_days" && repeat.days.some((d) => d > 28) && <p className="mt-1 text-xs text-muted">In shorter months it falls on the last day.</p>}
                  {get("repeat.days") && <p className="mt-1 text-xs text-red-600">{get("repeat.days")}</p>}
                </div>
              )}
              <Field label="Until" error={get("repeat.until")} hint={repeat.until ? undefined : `Six months, to ${formatDate(until)}`}>
                {(p) => <Input {...p} type="date" min={first} value={until} onChange={(e) => setRepeat((r) => ({ ...r, until: e.target.value }))} />}
              </Field>
            </>
          )}
        </div>

        <Field label="Task" error={get("taskId")} className="col-span-2">
          {(p) => (
            <SearchSelect
              {...p}
              value={f.taskId}
              onChange={(v) => set({ taskId: v })}
              placeholder="No task"
              options={(tasks.data?.tasks ?? []).map((t) => ({ value: t.id, label: t.name }))}
            />
          )}
        </Field>
        <Field label="Type" error={get("typeId") ?? get("name")}>
          {(p) =>
            newType === null ? (
              <Select {...p} value={f.typeId} onChange={(e) => (e.target.value === "+" ? setNewType("") : set({ typeId: e.target.value }))}>
                <option value="">No type</option>
                {types.data?.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
                <option value="+">+ New type…</option>
              </Select>
            ) : (
              <Input {...p} autoFocus placeholder="e.g. Snag" value={newType} onChange={(e) => setNewType(e.target.value)} onBlur={() => !newType.trim() && setNewType(null)} />
            )
          }
        </Field>
        <Field label="Priority">
          {(p) => (
            <Select {...p} value={f.priority} onChange={(e) => set({ priority: e.target.value as typeof f.priority })}>
              {PRIORITIES.map((x) => (
                <option key={x} value={x}>
                  {PRIORITY_LABELS[x]}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <div className="col-span-2 space-y-2">
          <p className="text-[13px] font-medium">Photos and files</p>
          {todo && todo.attachments.length > 0 && <AttachmentList files={todo.attachments} size="sm" />}
          <AttachmentPicker companyId={companyId} projectId={projectId} value={files} onChange={setFiles} label={todo ? "Add more" : "Attach photos or files"} />
        </div>
        <button type="submit" hidden />
      </form>
    </Drawer>
  );
}
