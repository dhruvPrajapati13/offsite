"use client";

import { queryOptions, useQuery, useQueryClient } from "@tanstack/react-query";
import type { Priority, RepeatRule } from "@offsite/shared";
import { api } from "@/lib/api";
import { useCompanyId } from "@/lib/company";
import type { FileDto } from "@/features/site/attachments";

export interface Todo {
  id: string;
  version: number;
  title: string;
  description: string | null;
  priority: Priority;
  status: "open" | "done";
  isPrivate: boolean;
  dueDate: string | null;
  dueTime: string | null;
  overdue: boolean;
  type: { id: string; name: string } | null;
  task: { id: string; name: string } | null;
  repeat: RepeatRule | null;
  nextDue: string | null;
  assignee: { id: string; name: string } | null;
  createdByName: string | null;
  isMine: boolean;
  completedByName: string | null;
  completedAt: string | null;
  createdAt: string;
  commentCount: number;
  attachments: FileDto[];
  canToggle: boolean;
  canDelete: boolean;
}

export interface TodoDetail extends Todo {
  comments: { id: string; body: string; authorName: string; isMine: boolean; createdAt: string; attachments: FileDto[] }[];
}

export interface TodoFilters {
  status?: "open" | "done";
  mine?: boolean;
  taskId?: string;
}

export const todosBase = (companyId: string, projectId: string) => `/companies/${companyId}/projects/${projectId}/todos`;

/** What the To do tab starts with. */
export const OPEN_TODOS: TodoFilters = { status: "open", mine: false };

export function todosQuery(companyId: string, projectId: string, filters: TodoFilters) {
  const params = new URLSearchParams();
  if (filters.status) params.set("status", filters.status);
  if (filters.mine) params.set("mine", "1");
  if (filters.taskId) params.set("taskId", filters.taskId);
  return queryOptions({
    queryKey: ["todos", companyId, projectId, "list", filters],
    queryFn: () => api<Todo[]>(`${todosBase(companyId, projectId)}?${params}`),
  });
}

export const useTodos = (projectId: string, filters: TodoFilters) => useQuery(todosQuery(useCompanyId(), projectId, filters));

export function useTodo(projectId: string, todoId: string | null) {
  const companyId = useCompanyId();
  return useQuery({
    queryKey: ["todos", companyId, projectId, "detail", todoId],
    queryFn: () => api<TodoDetail>(`${todosBase(companyId, projectId)}/${todoId}`),
    enabled: !!todoId,
  });
}

export function useTodoTypes() {
  const companyId = useCompanyId();
  return useQuery({ queryKey: ["todo-types", companyId], queryFn: () => api<{ id: string; name: string }[]>(`/companies/${companyId}/todo-types`) });
}

/** Refreshes the project's to-dos, and the counts shown on its tasks. */
export function useInvalidateTodos(projectId: string) {
  const qc = useQueryClient();
  const companyId = useCompanyId();
  return () => Promise.all([qc.invalidateQueries({ queryKey: ["todos", companyId, projectId] }), qc.invalidateQueries({ queryKey: ["tasks", companyId, projectId, "list"] })]);
}

export const priorityTone = { high: "red", medium: "amber", low: "neutral" } as const;

/** "17:30" as "5:30 pm". */
export function clock(time: string) {
  const [h, m] = time.split(":").map(Number);
  return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "am" : "pm"}`;
}
