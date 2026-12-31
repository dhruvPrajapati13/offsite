"use client";

import { useParams } from "next/navigation";
import { Suspense, useState } from "react";
import { CheckCircle2, ListTodo, Plus } from "lucide-react";
import { addDaysIso } from "@offsite/shared";
import { usePermission } from "@/lib/company";
import { useOpenParam } from "@/lib/use-open-param";
import { Button } from "@/components/ui/button";
import { FilterBar, FilterField } from "@/components/ui/filter-bar";
import { Checkbox, Input, Select } from "@/components/ui/form";
import { Card, EmptyState, ErrorState, Spinner, segItem, segTrack } from "@/components/ui/misc";
import { todayIso } from "@/features/tasks/api";
import { useTodos, useTodoTypes, type Todo } from "@/features/todos/api";
import { TodoDetailDrawer } from "@/features/todos/todo-detail";
import { TodoFormDrawer } from "@/features/todos/todo-form";
import { TodoRow } from "@/features/todos/todo-row";

const STATUS_TABS = [
  { key: "open", label: "Open" },
  { key: "done", label: "Done" },
  { key: "all", label: "All" },
] as const;
const DUE = { "": "Any due date", overdue: "Overdue", today: "Today", tomorrow: "Tomorrow", none: "No due date" } as const;
const NO_FILTER = { search: "", type: "", person: "", due: "" as keyof typeof DUE };

export default function ProjectTodosPage() {
  return (
    <Suspense fallback={<Spinner label="Loading to-dos" />}>
      <ProjectTodos />
    </Suspense>
  );
}

function ProjectTodos() {
  const { projectId } = useParams<{ projectId: string }>();
  const canEdit = usePermission("project", "edit");
  const [status, setStatus] = useState<"open" | "done" | "all">("open");
  const [mine, setMine] = useState(false);
  const [filter, setFilter] = useState(NO_FILTER);
  const [creating, setCreating] = useState(false);
  const [openId, setOpenId] = useOpenParam();
  const todos = useTodos(projectId, { status: status === "all" ? undefined : status, mine });
  const types = useTodoTypes();

  const all = todos.data ?? [];
  const today = todayIso();
  const due = (t: Todo) =>
    !filter.due || (filter.due === "none" ? !t.dueDate : filter.due === "overdue" ? t.overdue : t.dueDate === (filter.due === "today" ? today : addDaysIso(today, 1)));
  const rows = all.filter(
    (t) =>
      due(t) &&
      (!filter.type || t.type?.id === filter.type) &&
      (!filter.person || (filter.person === "none" ? !t.assignee : t.assignee?.id === filter.person)) &&
      (!filter.search || `${t.title} ${t.task?.name ?? ""}`.toLowerCase().includes(filter.search.trim().toLowerCase())),
  );
  const people = [...new Map(all.flatMap((t) => (t.assignee ? [[t.assignee.id, t.assignee.name] as const] : [])))].sort((a, b) => a[1].localeCompare(b[1]));

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-4 phone:w-full phone:justify-between">
          <div className={segTrack} role="tablist" aria-label="Filter to-dos">
            {STATUS_TABS.map((t) => (
              <button key={t.key} role="tab" aria-selected={status === t.key} onClick={() => setStatus(t.key)} className={segItem(status === t.key)}>
                {t.label}
              </button>
            ))}
          </div>
          <Checkbox label="My to-dos" checked={mine} onChange={(e) => setMine(e.target.checked)} />
        </div>
        {canEdit && (
          <Button className="phone:w-full" onClick={() => setCreating(true)}>
            <Plus className="h-4 w-4" /> New to-do
          </Button>
        )}
      </div>

      {(all.length > 0 || filter !== NO_FILTER) && (
        <div className="mb-3">
          <FilterBar
            search={<Input aria-label="Search to-dos" placeholder="Search to-dos" className="w-56" value={filter.search} onChange={(e) => setFilter((f) => ({ ...f, search: e.target.value }))} />}
            count={[filter.due, filter.person, filter.type].filter(Boolean).length}
            onClear={() => setFilter((f) => ({ ...NO_FILTER, search: f.search }))}
          >
            <FilterField label="Due">
              <Select value={filter.due} onChange={(e) => setFilter((f) => ({ ...f, due: e.target.value as keyof typeof DUE }))}>
                {Object.entries(DUE).map(([k, label]) => (
                  <option key={k} value={k}>
                    {label}
                  </option>
                ))}
              </Select>
            </FilterField>
            <FilterField label="Assigned to">
              <Select value={filter.person} onChange={(e) => setFilter((f) => ({ ...f, person: e.target.value }))}>
                <option value="">Anyone</option>
                <option value="none">Unassigned</option>
                {people.map(([id, name]) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </Select>
            </FilterField>
            {!!types.data?.length && (
              <FilterField label="Type">
                <Select value={filter.type} onChange={(e) => setFilter((f) => ({ ...f, type: e.target.value }))}>
                  <option value="">Any type</option>
                  {types.data.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </Select>
              </FilterField>
            )}
          </FilterBar>
        </div>
      )}

      <Card>
        {todos.isLoading ? (
          <Spinner label="Loading to-dos" />
        ) : todos.error ? (
          <ErrorState error={todos.error} onRetry={() => todos.refetch()} />
        ) : !all.length ? (
          <EmptyState icon={status === "done" ? <CheckCircle2 className="h-5 w-5" /> : <ListTodo className="h-5 w-5" />} title={emptyTitle(status, mine)}>
            {canEdit && status !== "done" ? "Add action items for the site team, with a due date and photos." : undefined}
          </EmptyState>
        ) : !rows.length ? (
          <EmptyState title="No to-do matches" action={<Button variant="secondary" onClick={() => setFilter(NO_FILTER)}>Clear filters</Button>} />
        ) : (
          <ul className="divide-y divide-line">
            {rows.map((t) => (
              <TodoRow key={t.id} projectId={projectId} todo={t} onOpen={() => setOpenId(t.id)} />
            ))}
          </ul>
        )}
      </Card>

      <TodoFormDrawer open={creating} onClose={() => setCreating(false)} projectId={projectId} />
      <TodoDetailDrawer projectId={projectId} todoId={openId} onClose={() => setOpenId(null)} />
    </div>
  );
}

function emptyTitle(status: "open" | "done" | "all", mine: boolean) {
  if (status === "done") return mine ? "Nothing of yours is done yet" : "No completed to-dos yet";
  if (status === "open") return mine ? "Nothing for you to do" : "No open to-dos";
  return "No to-dos yet";
}
