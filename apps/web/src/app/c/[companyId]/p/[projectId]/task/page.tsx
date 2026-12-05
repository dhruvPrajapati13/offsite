"use client";

import { useParams } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { AlertTriangle, ChevronDown, ChevronRight, GanttChart, Link2, List, ListChecks, Plus } from "lucide-react";
import { api } from "@/lib/api";
import { usePermission } from "@/lib/company";
import { formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/overlay";
import { Avatar, Badge, Card, EmptyState, ErrorState, ProgressBar, RowMenu, Spinner } from "@/components/ui/misc";
import { qty, statusMeta, tasksBase, useInvalidateTasks, useTasks, type Task } from "@/features/tasks/api";
import { TaskFormDrawer } from "@/features/tasks/task-form";
import { ProgressDrawer } from "@/features/tasks/progress-drawer";
import { TaskTimeline } from "@/features/tasks/timeline";

type FormState = { task?: Task; parentId?: string } | null;

export default function ProjectTasks() {
  const { companyId, projectId } = useParams<{ companyId: string; projectId: string }>();
  const canEdit = usePermission("project", "edit");
  const canDelete = usePermission("project", "delete");
  const list = useTasks(projectId);
  const invalidate = useInvalidateTasks(projectId);
  const [view, setView] = useState<"list" | "timeline">("list");
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [form, setForm] = useState<FormState>(null);
  const [progressId, setProgressId] = useState<string | null>(null);
  const [toDelete, setToDelete] = useState<Task | null>(null);
  const [deleting, setDeleting] = useState(false);

  const tasks = list.data?.tasks ?? [];
  const visible = tasks.filter((t) => !t.parentId || !collapsed.has(t.parentId));
  // Look the task up from fresh data so the progress panel updates after each entry.
  const progressTask = tasks.find((t) => t.id === progressId) ?? null;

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

  // Clicking a row: record progress on a leaf, or edit a group.
  const open = (t: Task) => {
    if (!t.isGroup) setProgressId(t.id);
    else if (canEdit) setForm({ task: t });
  };

  const menu = (t: Task) => (
    <RowMenu
      items={[
        { label: "Progress", onClick: () => setProgressId(t.id), hidden: t.isGroup },
        { label: "Add sub-task", onClick: () => setForm({ parentId: t.id }), hidden: !canEdit || !!t.parentId || (!t.isGroup && t.doneQty > 0) },
        { label: "Edit", onClick: () => setForm({ task: t }), hidden: !canEdit },
        { label: "Delete", danger: true, onClick: () => setToDelete(t), hidden: !canDelete },
      ]}
    />
  );

  const s = list.data?.summary;
  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2 text-xs">
          {s && (
            <>
              <Chip label="Tasks" value={s.total} />
              <Chip label="Completed" value={s.completed} tone="text-emerald-700" />
              <Chip label="In progress" value={s.inProgress} tone="text-sky-700" />
              <Chip label="Delayed" value={s.delayed} tone={s.delayed ? "text-red-700" : undefined} />
              <Chip label="Not started" value={s.notStarted} />
            </>
          )}
        </div>
        <div className="flex gap-2">
          <div className="inline-flex rounded-lg border border-line bg-white p-0.5" role="tablist" aria-label="View">
            {(
              [
                ["list", "List", <List key="l" className="h-3.5 w-3.5" />],
                ["timeline", "Timeline", <GanttChart key="g" className="h-3.5 w-3.5" />],
              ] as const
            ).map(([key, label, icon]) => (
              <button
                key={key}
                role="tab"
                aria-selected={view === key}
                onClick={() => setView(key)}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm",
                  view === key ? "bg-brand-600 font-medium text-white" : "text-muted hover:text-text",
                )}
              >
                {icon} {label}
              </button>
            ))}
          </div>
          {canEdit && (
            <Button onClick={() => setForm({})}>
              <Plus className="h-4 w-4" /> New task
            </Button>
          )}
        </div>
      </div>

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
        ) : view === "timeline" ? (
          <TaskTimeline tasks={visible} onOpen={open} />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-line text-left text-xs text-muted">
                  <th className="px-4 py-2.5 font-medium">Task</th>
                  <th className="hidden px-4 py-2.5 font-medium lg:table-cell">Assigned to</th>
                  <th className="hidden px-4 py-2.5 font-medium md:table-cell">Schedule</th>
                  <th className="px-4 py-2.5 font-medium">Progress</th>
                  <th className="hidden px-4 py-2.5 font-medium sm:table-cell">Status</th>
                  <th className="w-12" />
                </tr>
              </thead>
              <tbody>
                {visible.map((t) => {
                  const meta = statusMeta[t.status];
                  return (
                    <tr key={t.id} className={cn("border-b border-line last:border-0 hover:bg-surface/70", t.isGroup && "bg-surface/40")}>
                      <td className="px-4 py-2.5">
                        <div className={cn("flex items-center gap-1.5", t.parentId && "pl-6")}>
                          {t.isGroup && (
                            <button
                              onClick={() => toggleGroup(t.id)}
                              className="rounded p-0.5 text-muted hover:bg-surface hover:text-text"
                              aria-label={collapsed.has(t.id) ? `Expand ${t.name}` : `Collapse ${t.name}`}
                              aria-expanded={!collapsed.has(t.id)}
                            >
                              {collapsed.has(t.id) ? <ChevronRight className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                            </button>
                          )}
                          <button onClick={() => open(t)} className={cn("text-left hover:text-brand-700", t.isGroup && "font-semibold")}>
                            {t.name}
                          </button>
                          {t.dependsOn && (
                            <span
                              className={cn("inline-flex", t.dependencyConflict ? "text-amber-accent" : "text-muted")}
                              title={
                                t.dependencyConflict
                                  ? `Starts before “${t.dependsOn.name}” finishes`
                                  : `Starts after “${t.dependsOn.name}”`
                              }
                            >
                              {t.dependencyConflict ? <AlertTriangle className="h-3.5 w-3.5" /> : <Link2 className="h-3.5 w-3.5" />}
                              <span className="sr-only">
                                {t.dependencyConflict ? `Starts before ${t.dependsOn.name} finishes` : `Depends on ${t.dependsOn.name}`}
                              </span>
                            </span>
                          )}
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
                        <span className="block text-xs text-muted">{t.durationDays} days</span>
                      </td>
                      <td className="px-4 py-2.5">
                        <ProgressBar value={t.progress} />
                        {!t.isGroup && (
                          <span className="num block text-xs text-muted">
                            {qty(t.doneQty)}/{qty(t.plannedQty)} {t.unit}
                          </span>
                        )}
                      </td>
                      <td className="hidden px-4 py-2.5 sm:table-cell">
                        <Badge tone={meta.tone}>
                          {meta.label}
                          {t.status === "delayed" && ` +${t.delayDays}d`}
                        </Badge>
                      </td>
                      <td className="px-2">{menu(t)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <TaskFormDrawer open={!!form} onClose={() => setForm(null)} projectId={projectId} tasks={tasks} task={form?.task} parentId={form?.parentId} />
      <ProgressDrawer projectId={projectId} task={progressTask} onClose={() => setProgressId(null)} />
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

function Chip({ label, value, tone }: { label: string; value: number; tone?: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-white px-3 py-1">
      <span className="text-muted">{label}</span>
      <span className={cn("num font-semibold", tone)}>{value}</span>
    </span>
  );
}
