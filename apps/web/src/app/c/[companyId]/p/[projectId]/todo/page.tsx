"use client";

import { useParams } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { CheckCircle2, ListTodo, MessageSquare, Paperclip, Plus } from "lucide-react";
import { PRIORITY_LABELS } from "@offsite/shared";
import { api } from "@/lib/api";
import { useCompany, usePermission } from "@/lib/company";
import { formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/form";
import { Avatar, Badge, Card, EmptyState, ErrorState, Spinner } from "@/components/ui/misc";
import { priorityTone, todosBase, useInvalidateTodos, useTodos, type Todo, type TodoFilters } from "@/features/todos/api";
import { TodoDetailDrawer } from "@/features/todos/todo-detail";
import { useOpenParam } from "@/lib/use-open-param";
import { TodoFormDrawer } from "@/features/todos/todo-form";

const STATUS_TABS = [
  { key: "open", label: "Open" },
  { key: "done", label: "Done" },
  { key: "all", label: "All" },
] as const;

export default function ProjectTodos() {
  const { companyId, projectId } = useParams<{ companyId: string; projectId: string }>();
  const company = useCompany();
  const canEdit = usePermission("project", "edit");
  const [status, setStatus] = useState<"open" | "done" | "all">("open");
  const [mine, setMine] = useState(false);
  const [creating, setCreating] = useState(false);
  const [openId, setOpenId] = useOpenParam();
  const [toggling, setToggling] = useState<string | null>(null);
  const filters: TodoFilters = { status: status === "all" ? undefined : status, mine };
  const todos = useTodos(projectId, filters);
  const invalidate = useInvalidateTodos(projectId);

  async function toggle(t: Todo) {
    setToggling(t.id);
    try {
      await api(`${todosBase(companyId, projectId)}/${t.id}/status`, { method: "PATCH", body: { status: t.status === "open" ? "done" : "open" } });
      await invalidate();
      toast.success(t.status === "open" ? `“${t.title}” done` : "Reopened");
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setToggling(null);
    }
  }

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-4">
          <div className="inline-flex rounded-lg border border-line bg-white p-0.5" role="tablist" aria-label="Filter to-dos">
            {STATUS_TABS.map((t) => (
              <button
                key={t.key}
                role="tab"
                aria-selected={status === t.key}
                onClick={() => setStatus(t.key)}
                className={cn(
                  "rounded-md px-3 py-1.5 text-sm transition-colors",
                  status === t.key ? "bg-brand-600 font-medium text-white" : "text-muted hover:text-text",
                )}
              >
                {t.label}
              </button>
            ))}
          </div>
          <Checkbox label="Assigned to me" checked={mine} onChange={(e) => setMine(e.target.checked)} />
        </div>
        {canEdit && (
          <Button onClick={() => setCreating(true)}>
            <Plus className="h-4 w-4" /> New to-do
          </Button>
        )}
      </div>

      <Card>
        {todos.isLoading ? (
          <Spinner label="Loading to-dos" />
        ) : todos.error ? (
          <ErrorState error={todos.error} onRetry={() => todos.refetch()} />
        ) : !todos.data?.length ? (
          <EmptyState icon={status === "done" ? <CheckCircle2 className="h-5 w-5" /> : <ListTodo className="h-5 w-5" />} title={emptyTitle(status, mine)}>
            {canEdit && status !== "done" ? "Add action items for the site team, with a due date and photos." : undefined}
          </EmptyState>
        ) : (
          <ul className="divide-y divide-line">
            {todos.data.map((t) => {
              const canToggle = canEdit || t.assignee?.id === company?.memberId;
              const files = t.attachments.length;
              return (
                <li key={t.id} className="flex items-center gap-3 px-4 py-3 hover:bg-surface/70">
                  <input
                    type="checkbox"
                    className="h-4 w-4 shrink-0 rounded border-line accent-brand-600 disabled:cursor-not-allowed"
                    checked={t.status === "done"}
                    disabled={!canToggle || toggling === t.id}
                    onChange={() => toggle(t)}
                    aria-label={t.status === "open" ? `Mark “${t.title}” done` : `Reopen “${t.title}”`}
                    title={canToggle ? undefined : "Only the assignee or a project editor can change this"}
                  />
                  <button onClick={() => setOpenId(t.id)} className="min-w-0 flex-1 text-left">
                    <span className={cn("block truncate text-sm font-medium", t.status === "done" && "text-muted line-through")}>{t.title}</span>
                    <span className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
                      {t.dueDate && (
                        <span className={cn(t.overdue && "font-medium text-red-700")}>
                          {t.overdue ? "Overdue · " : "Due "}
                          {formatDate(t.dueDate)}
                        </span>
                      )}
                      {t.commentCount > 0 && (
                        <span className="inline-flex items-center gap-1">
                          <MessageSquare className="h-3 w-3" /> {t.commentCount}
                        </span>
                      )}
                      {files > 0 && (
                        <span className="inline-flex items-center gap-1">
                          <Paperclip className="h-3 w-3" /> {files}
                        </span>
                      )}
                    </span>
                  </button>
                  <Badge tone={priorityTone[t.priority]} className="hidden sm:inline-flex">
                    {PRIORITY_LABELS[t.priority]}
                  </Badge>
                  <span className="hidden w-40 items-center gap-2 md:flex">
                    {t.assignee ? (
                      <>
                        <Avatar name={t.assignee.name} size="sm" color="#334155" />
                        <span className="truncate text-sm">{t.assignee.name}</span>
                      </>
                    ) : (
                      <span className="text-sm text-muted">Unassigned</span>
                    )}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </Card>

      <TodoFormDrawer open={creating} onClose={() => setCreating(false)} projectId={projectId} onSaved={(t) => setOpenId(t.id)} />
      <TodoDetailDrawer projectId={projectId} todoId={openId} onClose={() => setOpenId(null)} />
    </div>
  );
}

function emptyTitle(status: "open" | "done" | "all", mine: boolean) {
  if (status === "done") return mine ? "Nothing of yours is done yet" : "No completed to-dos yet";
  if (status === "open") return mine ? "Nothing assigned to you" : "No open to-dos";
  return "No to-dos yet";
}
