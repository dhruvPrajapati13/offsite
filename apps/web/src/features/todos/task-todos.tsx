"use client";

import { useState } from "react";
import { usePermission } from "@/lib/company";
import { Button } from "@/components/ui/button";
import { ErrorState, Spinner } from "@/components/ui/misc";
import { useTodos } from "./api";
import { TodoDetailDrawer } from "./todo-detail";
import { TodoFormDrawer } from "./todo-form";
import { TodoRow } from "./todo-row";

/** The to-dos of one task, in its panel. */
export function TaskTodos({ projectId, task }: { projectId: string; task: { id: string } }) {
  const canEdit = usePermission("project", "edit");
  const todos = useTodos(projectId, { taskId: task.id });
  const [adding, setAdding] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  return (
    <div className="space-y-4">
      {canEdit && (
        <Button variant="secondary" size="sm" onClick={() => setAdding(true)}>
          Add a to-do
        </Button>
      )}
      {todos.isLoading ? (
        <Spinner label="Loading to-dos" />
      ) : todos.error ? (
        <ErrorState error={todos.error} onRetry={() => todos.refetch()} />
      ) : !todos.data?.length ? (
        <p className="text-sm text-muted">No to-dos for this task.</p>
      ) : (
        <ul className="divide-y divide-line rounded-lg border border-line">
          {todos.data.map((t) => (
            <TodoRow key={t.id} projectId={projectId} todo={t} onOpen={() => setOpenId(t.id)} short />
          ))}
        </ul>
      )}
      <TodoFormDrawer open={adding} onClose={() => setAdding(false)} projectId={projectId} taskId={task.id} />
      <TodoDetailDrawer projectId={projectId} todoId={openId} onClose={() => setOpenId(null)} />
    </div>
  );
}
