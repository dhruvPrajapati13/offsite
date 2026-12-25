"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { useCompanyId } from "@/lib/company";
import type { FileDto } from "@/features/site/attachments";

export type TaskStatus = "completed" | "in_progress" | "delayed" | "not_started";

export interface Task {
  version: number;
  id: string;
  parentId: string | null;
  name: string;
  isGroup: boolean;
  startDate: string;
  endDate: string;
  durationDays: number;
  unit: string;
  plannedQty: number;
  doneQty: number;
  progress: number;
  status: TaskStatus;
  delayDays: number;
  assignee: { id: string; name: string } | null;
  dependsOn: { id: string; name: string } | null;
  dependencyConflict: boolean;
}

export interface TaskList {
  tasks: Task[];
  summary: { total: number; completed: number; inProgress: number; delayed: number; notStarted: number };
}

export interface ProgressEntry {
  id: string;
  date: string;
  quantity: number;
  note: string | null;
  createdByName: string;
  isMine: boolean;
  createdAt: string;
  attachments: FileDto[];
}

export const tasksBase = (companyId: string, projectId: string) => `/companies/${companyId}/projects/${projectId}/tasks`;

export function useTasks(projectId: string) {
  const companyId = useCompanyId();
  return useQuery({ queryKey: ["tasks", companyId, projectId, "list"], queryFn: () => api<TaskList>(tasksBase(companyId, projectId)) });
}

export function useTaskProgress(projectId: string, taskId: string | null) {
  const companyId = useCompanyId();
  return useQuery({
    queryKey: ["tasks", companyId, projectId, "progress", taskId],
    queryFn: () => api<ProgressEntry[]>(`${tasksBase(companyId, projectId)}/${taskId}/progress`),
    enabled: !!taskId,
  });
}

/** Task changes move project progress, so project queries refresh too. */
export function useInvalidateTasks(projectId: string) {
  const qc = useQueryClient();
  const companyId = useCompanyId();
  return () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: ["tasks", companyId, projectId] }),
      qc.invalidateQueries({ queryKey: ["projects", companyId] }),
    ]);
}

export const statusMeta: Record<TaskStatus, { label: string; tone: "green" | "blue" | "red" | "neutral" }> = {
  completed: { label: "Completed", tone: "green" },
  in_progress: { label: "In progress", tone: "blue" },
  delayed: { label: "Delayed", tone: "red" },
  not_started: { label: "Not started", tone: "neutral" },
};

/** "12.5" or "40" without trailing zeros. */
export const qty = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(3).replace(/\.?0+$/, ""));

export function todayIso() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
