"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { Priority } from "@offsite/shared";
import { api } from "@/lib/api";
import { useCompanyId } from "@/lib/company";
import type { FileDto } from "@/features/site/attachments";

export interface Todo {
  id: string;
  title: string;
  description: string | null;
  priority: Priority;
  status: "open" | "done";
  dueDate: string | null;
  overdue: boolean;
  assignee: { id: string; name: string } | null;
  createdByName: string | null;
  completedByName: string | null;
  completedAt: string | null;
  createdAt: string;
  commentCount: number;
  attachments: FileDto[];
}

export interface TodoComment {
  id: string;
  body: string;
  authorName: string;
  isMine: boolean;
  createdAt: string;
  attachments: FileDto[];
}

export interface TodoDetail extends Todo {
  comments: TodoComment[];
}

export interface TodoFilters {
  status?: "open" | "done";
  mine?: boolean;
}

export const todosBase = (companyId: string, projectId: string) => `/companies/${companyId}/projects/${projectId}/todos`;

export function useTodos(projectId: string, filters: TodoFilters) {
  const companyId = useCompanyId();
  const params = new URLSearchParams();
  if (filters.status) params.set("status", filters.status);
  if (filters.mine) params.set("mine", "1");
  return useQuery({
    queryKey: ["todos", companyId, projectId, "list", filters],
    queryFn: () => api<Todo[]>(`${todosBase(companyId, projectId)}?${params}`),
  });
}

export function useTodo(projectId: string, todoId: string | null) {
  const companyId = useCompanyId();
  return useQuery({
    queryKey: ["todos", companyId, projectId, "detail", todoId],
    queryFn: () => api<TodoDetail>(`${todosBase(companyId, projectId)}/${todoId}`),
    enabled: !!todoId,
  });
}

/** Refreshes the project's to-dos plus project counts (open to-dos, pending summary). */
export function useInvalidateTodos(projectId: string) {
  const qc = useQueryClient();
  const companyId = useCompanyId();
  return () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: ["todos", companyId, projectId] }),
      qc.invalidateQueries({ queryKey: ["projects", companyId] }),
    ]);
}

export const priorityTone = { high: "red", medium: "amber", low: "neutral" } as const;
