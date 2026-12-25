"use client";

import { useParams } from "next/navigation";
import { Suspense, useState } from "react";
import { toast } from "sonner";
import { AlertTriangle, ChevronDown, ChevronRight, GanttChart, Link2, List, ListChecks, Plus, RefreshCw } from "lucide-react";
import { TASK_STATUS_LABELS, TASK_STATUSES, type TaskStatus } from "@offsite/shared";
import { api } from "@/lib/api";
import { usePermission } from "@/lib/company";
import { formatDate } from "@/lib/format";
import { useOpenParam } from "@/lib/use-open-param";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/form";
import { ConfirmDialog } from "@/components/ui/overlay";
import { Avatar, Badge, Card, EmptyState, ErrorState, ProgressBar, RowMenu, Spinner, segItem, segTrack } from "@/components/ui/misc";
import { calendarOf, linkText, qty, statusMeta, tasksBase, useInvalidateTasks, useTasks, type Task } from "@/features/tasks/api";
import { ReplanDrawer } from "@/features/tasks/replan-drawer";
import { StatusDialog } from "@/features/tasks/status-dialog";
import { TaskDrawer } from "@/features/tasks/task-drawer";
import { TaskFormDrawer } from "@/features/tasks/task-form";
import { TaskTimeline } from "@/features/tasks/timeline";

type FormState = { task?: Task; parentId?: string } | null;
const NO_FILTER = { search: "", status: "", person: "" };

export default function ProjectTasksPage() {
  return (
    <Suspense fallback={<Spinner label="Loading tasks" />}>
      <ProjectTasks />
    </Suspense>
  );
}

function ProjectTasks() {
  const { companyId, projectId } = useParams<{ companyId: string; projectId: string }>();
  const canEdit = usePermission("project", "edit");
  const canDelete = usePermission("project", "delete");
  const list = useTasks(projectId);
  const invalidate = useInvalidateTasks(projectId);
  const [view, setView] = useState<"list" | "timeline">("list");
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [filter, setFilter] = useState(NO_FILTER);
  const [form, setForm] = useState<FormState>(null);
  const [openId, setOpenId] = useOpenParam();
  const [status, setStatus] = useState<{ task: Task; initial?: TaskStatus } | null>(null);
  const [replanning, setReplanning] = useState(false);
  const [toDelete, setToDelete] = useState<Task | null>(null);
  const [deleting, setDeleting] = useState(false);

  const tasks = list.data?.tasks ?? [];
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const parents = (t: Task): Task[] => {
    const up = t.parentId ? byId.get(t.parentId) : undefined;
    return up ? [up, ...parents(up)] : [];
  };
  const filtering = !!(filter.search || filter.status || filter.person);
  const matches = (t: Task) =>
    (!filter.search || t.name.toLowerCase().includes(filter.search.trim().toLowerCase())) &&
    (!filter.status || (filter.status === "late" ? t.delayDays > 0 && !t.isGroup : t.status === filter.status && !t.isGroup)) &&
    (!filter.person || (filter.person === "none" ? !t.assignee && !t.isGroup : t.assignee?.id === filter.person));
  // Matching tasks are shown inside their groups.
  const found = filtering ? tasks.filter(matches) : tasks;
  const keep = new Set(found.flatMap((t) => [t.id, ...parents(t).map((p) => p.id)]));
  const visible = tasks.filter((t) => keep.has(t.id) && (filtering || !parents(t).some((p) => collapsed.has(p.id))));
  const people = [...new Map(tasks.flatMap((t) => (t.assignee ? [[t.assignee.id, t.assignee.name] as const] : [])))].sort((a, b) => a[1].localeCompare(b[1]));
  // Looked up from fresh data so the panel updates after each change.
  const openTask = openId ? byId.get(openId) ?? null : null;

  const toggleGroup = (id: string) =>
    setCollapsed((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  async function remove() {
    if (!toDelete) return;
    setDeleting(true);
    try {
      await api(`${tasksBase(companyId, projectId)}/${toDelete.id}`, { method: "DELETE" });
      await invalidate();
      toast.success("Task deleted");
      setToDelete(null);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setDeleting(false);
    }
  }

  const menu = (t: Task) => (
    <RowMenu
      label={`Actions for ${t.name}`}
      items={[
        { label: "Open", onClick: () => setOpenId(t.id) },
        { label: "Change status", onClick: () => setStatus({ task: t }), hidden: !canEdit || t.isGroup },
        { label: "Add sub-task", onClick: () => setForm({ parentId: t.id }), hidden: !canEdit || t.level >= 5 || t.status === "cancelled" || (!t.isGroup && t.doneQty > 0) },
        { label: "Edit", onClick: () => setForm({ task: t }), hidden: !canEdit },
        { label: "Delete", danger: true, onClick: () => setToDelete(t), hidden: !canDelete },
      ]}
    />
  );
  const statusCell = (t: Task) => {
    const meta = statusMeta(t.status);
    return (
      <span className="flex flex-wrap items-center gap-1">
        <Badge tone={meta.tone}>{meta.label}</Badge>
        {t.delayDays > 0 && <Badge tone="red">{t.delayDays}d late</Badge>}
        {t.readyToComplete && canEdit && (
          <button onClick={() => setStatus({ task: t, initial: "completed" })} className="text-xs font-medium text-brand-700 hover:underline">
            Mark completed
          </button>
        )}
        {!!t.baseline && t.baseline.slipDays > 0 && <span className="block w-full text-xs text-muted">{t.baseline.slipDays}d behind the baseline</span>}
      </span>
    );
  };

  const s = list.data?.summary;
  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2 text-xs">
          {s && (
            <>
              <Chip label="Tasks" value={s.total} />
              <Chip label="Completed" value={s.completed} tone="text-emerald-700" />
              <Chip label="Ongoing" value={s.ongoing} tone="text-sky-700" />
              <Chip label="Late" value={s.delayed} tone={s.delayed ? "text-red-700" : undefined} />
              <Chip label="Not started" value={s.notStarted} />
              {s.onHold + s.needsRevision > 0 && <Chip label="On hold or to revise" value={s.onHold + s.needsRevision} tone="text-amber-700" />}
            </>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          <div className={segTrack} role="tablist" aria-label="View">
            {(
              [
                ["list", "List", <List key="l" className="h-3.5 w-3.5" />],
                ["timeline", "Timeline", <GanttChart key="g" className="h-3.5 w-3.5" />],
              ] as const
            ).map(([key, label, icon]) => (
              <button key={key} role="tab" aria-selected={view === key} onClick={() => setView(key)} className={segItem(view === key)}>
                {icon} {label}
              </button>
            ))}
          </div>
          {canEdit && tasks.length > 0 && (
            <Button variant="secondary" onClick={() => setReplanning(true)}>
              <RefreshCw className="h-4 w-4" /> Replan
            </Button>
          )}
          {canEdit && (
            <Button onClick={() => setForm({})}>
              <Plus className="h-4 w-4" /> New task
            </Button>
          )}
        </div>
      </div>

      {tasks.length > 0 && (
        <div className="mb-3 grid grid-cols-2 gap-2 sm:flex">
          <Input aria-label="Search tasks" placeholder="Search tasks" className="col-span-2 sm:w-64" value={filter.search} onChange={(e) => setFilter((f) => ({ ...f, search: e.target.value }))} />
          <Select aria-label="Status" className="sm:w-44" value={filter.status} onChange={(e) => setFilter((f) => ({ ...f, status: e.target.value }))}>
            <option value="">Any status</option>
            <option value="late">Late</option>
            {TASK_STATUSES.map((x) => (
              <option key={x} value={x}>
                {TASK_STATUS_LABELS[x]}
              </option>
            ))}
          </Select>
          <Select aria-label="Assigned to" className="sm:w-44" value={filter.person} onChange={(e) => setFilter((f) => ({ ...f, person: e.target.value }))}>
            <option value="">Anyone</option>
            <option value="none">Unassigned</option>
            {people.map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </Select>
        </div>
      )}

      <Card className="overflow-hidden">
        {list.isLoading ? (
          <Spinner label="Loading tasks" />
        ) : list.error ? (
          <ErrorState error={list.error} onRetry={() => list.refetch()} />
        ) : !tasks.length ? (
          <EmptyState
            icon={<ListChecks className="h-5 w-5" />}
            title="No tasks yet"
            action={
              canEdit && (
                <Button onClick={() => setForm({})}>
                  <Plus className="h-4 w-4" /> Add the first task
                </Button>
              )
            }
          >
            Break the work into tasks with dates and quantities. Progress entries roll up into the project&apos;s progress.
          </EmptyState>
        ) : !visible.length ? (
          <EmptyState title="No task matches" action={<Button variant="secondary" onClick={() => setFilter(NO_FILTER)}>Clear filters</Button>} />
        ) : view === "timeline" ? (
          <TaskTimeline tasks={visible} all={found} calendar={calendarOf(list.data)} onOpen={(t) => setOpenId(t.id)} />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-line text-left text-xs text-muted">
                  <th className="px-4 py-2.5 font-medium">Task</th>
                  <th className="hidden px-4 py-2.5 font-medium lg:table-cell">Assigned to</th>
                  <th className="hidden px-4 py-2.5 font-medium md:table-cell">Schedule</th>
                  <th className="hidden px-4 py-2.5 font-medium sm:table-cell">Progress</th>
                  <th className="hidden px-4 py-2.5 font-medium sm:table-cell">Status</th>
                  <th className="w-12" />
                </tr>
              </thead>
              <tbody>
                {visible.map((t) => (
                  <tr key={t.id} className={cn("border-b border-line last:border-0 hover:bg-surface/70", t.isGroup && "bg-surface/40")}>
                    <td className="px-4 py-2.5">
                      <div className="flex items-center gap-1.5" style={{ paddingLeft: (t.level - 1) * 16 }}>
                        {t.isGroup && !filtering && (
                          <button
                            onClick={() => toggleGroup(t.id)}
                            className="rounded p-0.5 text-muted hover:bg-surface hover:text-text"
                            aria-label={collapsed.has(t.id) ? `Expand ${t.name}` : `Collapse ${t.name}`}
                            aria-expanded={!collapsed.has(t.id)}
                          >
                            {collapsed.has(t.id) ? <ChevronRight className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                          </button>
                        )}
                        <button onClick={() => setOpenId(t.id)} className={cn("text-left hover:text-brand-700", t.isGroup && "font-semibold", t.status === "cancelled" && "text-muted line-through")}>
                          {t.name}
                        </button>
                        {t.dependencies.length > 0 && <LinkMark task={t} />}
                      </div>
                      <div className="mt-1 sm:hidden" style={{ paddingLeft: (t.level - 1) * 16 }}>
                        {statusCell(t)}
                        <div className="mt-1.5">
                          <ProgressBar value={t.progress} />
                        </div>
                      </div>
                    </td>
                    <td className="hidden px-4 py-2.5 lg:table-cell">
                      {t.assignee ? (
                        <span className="flex items-center gap-2">
                          <Avatar name={t.assignee.name} size="sm" color="#334155" />
                          <span className="truncate">{t.assignee.name}</span>
                        </span>
                      ) : (
                        <span className="text-muted">—</span>
                      )}
                    </td>
                    <td className="hidden whitespace-nowrap px-4 py-2.5 md:table-cell">
                      {formatDate(t.startDate)} – {formatDate(t.endDate)}
                      <span className="block text-xs text-muted">
                        {t.workingDays} working {t.workingDays === 1 ? "day" : "days"}
                      </span>
                    </td>
                    <td className="hidden px-4 py-2.5 sm:table-cell">
                      <ProgressBar value={t.progress} />
                      {!t.isGroup && (
                        <span className="num block text-xs text-muted">
                          {qty(t.doneQty)}/{qty(t.plannedQty)} {t.unit}
                        </span>
                      )}
                    </td>
                    <td className="hidden px-4 py-2.5 sm:table-cell">{statusCell(t)}</td>
                    <td className="px-2">{menu(t)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <TaskDrawer projectId={projectId} task={openTask} onClose={() => setOpenId(null)} onEdit={(task) => setForm({ task })} onStatus={(task, initial) => setStatus({ task, initial })} />
      <TaskFormDrawer open={!!form} onClose={() => setForm(null)} projectId={projectId} list={list.data} task={form?.task && (byId.get(form.task.id) ?? form.task)} parentId={form?.parentId} />
      {status && <StatusDialog projectId={projectId} task={byId.get(status.task.id) ?? status.task} initial={status.initial} onClose={() => setStatus(null)} />}
      {replanning && <ReplanDrawer projectId={projectId} onClose={() => setReplanning(false)} />}
      <ConfirmDialog
        open={!!toDelete}
        onClose={() => setToDelete(null)}
        onConfirm={remove}
        loading={deleting}
        danger
        title="Delete task?"
        confirmLabel="Delete"
        message={
          <>
            <strong className="text-text">{toDelete?.name}</strong>
            {toDelete?.isGroup ? " and all its sub-tasks" : ""} will be removed, with their progress entries. Project progress will be recalculated.
          </>
        }
      />
    </div>
  );
}

function LinkMark({ task: t }: { task: Task }) {
  const text = t.dependencyConflict ? `Planned before ${formatDate(t.earliestStart)}, the first day its links allow` : `Starts ${t.dependencies.map(linkText).join(", ")}`;
  const Icon = t.dependencyConflict ? AlertTriangle : Link2;
  return (
    <span className={cn("inline-flex shrink-0", t.dependencyConflict ? "text-amber-accent" : "text-muted")} title={text}>
      <Icon className="h-3.5 w-3.5" aria-hidden />
      <span className="sr-only">{text}</span>
    </span>
  );
}

function Chip({ label, value, tone }: { label: string; value: number; tone?: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-white px-3 py-1">
      <span className="text-muted">{label}</span>
      <span className={cn("num font-semibold", tone)}>{value}</span>
    </span>
  );
}
