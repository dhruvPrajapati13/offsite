"use client";

import { queryOptions, useQuery, useQueryClient } from "@tanstack/react-query";
import { TASK_STATUS_LABELS, todayIso as todayIn, type DayStatusCalendar, type DelayCategory, type DependencyType, type TaskCounts, type TaskResourceKind, type TaskStatus } from "@offsite/shared";
import { api } from "@/lib/api";
import { useCompanyId } from "@/lib/company";
import type { FileDto } from "@/features/site/attachments";

export interface TaskLinkDto {
  taskId: string;
  name: string;
  type: DependencyType;
  offsetDays: number;
}

export interface Task {
  version: number;
  id: string;
  parentId: string | null;
  name: string;
  isGroup: boolean;
  /** 1 for a top-level task. */
  level: number;
  startDate: string;
  endDate: string;
  actualStart: string | null;
  actualEnd: string | null;
  forecastEnd: string | null;
  durationDays: number;
  workingDays: number;
  unit: string;
  plannedQty: number;
  doneQty: number;
  progress: number;
  status: TaskStatus;
  /** Days past the planned end, while work is left. */
  delayDays: number;
  /** All planned work is recorded, but the task isn't marked completed. */
  readyToComplete: boolean;
  assignee: { id: string; name: string } | null;
  dependencies: TaskLinkDto[];
  earliestStart: string | null;
  dependencyConflict: boolean;
  baseline: { startDate: string; endDate: string; slipDays: number } | null;
  openTodos: number;
  loggedDelayDays: number;
}

export interface TaskList {
  tasks: Task[];
  summary: TaskCounts;
  baseline: { id: string; name: string; createdAt: string } | null;
  calendar: { weekOffDays: number[]; holidays: string[] };
}

export interface TaskResource {
  /** null: used on the task without being planned. */
  id: string | null;
  kind: TaskResourceKind;
  materialId: string | null;
  trade: string | null;
  name: string;
  unit: string;
  planned: number;
  expected: number;
  actual: number;
  variance: number;
}

export interface TaskDelay {
  id: string;
  kind: "delay" | "at_risk";
  category: DelayCategory;
  date: string;
  days: number;
  reason: string;
  createdByName: string;
  isMine: boolean;
  attachments: FileDto[];
}

export interface TaskDetail {
  resources: TaskResource[];
  delays: TaskDelay[];
  boqItems: { id: string; name: string; quantity: number; unit: string }[];
  waitedOnBy: TaskLinkDto[];
}

export interface Baseline {
  id: string;
  name: string;
  isPrimary: boolean;
  createdAt: string;
  createdByName: string | null;
  tasks: number;
}

export interface ReplanPreview {
  changes: { id: string; name: string; group: string | null; from: Span; to: Span }[];
  projectEnd: { from: string | null; to: string | null };
}
interface Span {
  startDate: string;
  endDate: string;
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

export const tasksQuery = (companyId: string, projectId: string) =>
  queryOptions({ queryKey: ["tasks", companyId, projectId, "list"], queryFn: () => api<TaskList>(tasksBase(companyId, projectId)) });

export const useTasks = (projectId: string) => useQuery(tasksQuery(useCompanyId(), projectId));

export function useTaskProgress(projectId: string, taskId: string | null) {
  const companyId = useCompanyId();
  return useQuery({
    queryKey: ["tasks", companyId, projectId, "progress", taskId],
    queryFn: () => api<ProgressEntry[]>(`${tasksBase(companyId, projectId)}/${taskId}/progress`),
    enabled: !!taskId,
  });
}

export function useTaskDetail(projectId: string, taskId: string) {
  const companyId = useCompanyId();
  return useQuery({ queryKey: ["tasks", companyId, projectId, "detail", taskId], queryFn: () => api<TaskDetail>(`${tasksBase(companyId, projectId)}/${taskId}`) });
}

export function useBaselines(projectId: string, enabled: boolean) {
  const companyId = useCompanyId();
  return useQuery({ queryKey: ["tasks", companyId, projectId, "baselines"], queryFn: () => api<Baseline[]>(`${tasksBase(companyId, projectId)}/baselines`), enabled });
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

export const calendarOf = (list: TaskList | undefined): DayStatusCalendar => ({ holidays: new Set(list?.calendar.holidays), weekOffDays: list?.calendar.weekOffDays ?? [] });

const TONES = { completed: "green", ongoing: "blue", not_started: "neutral", on_hold: "amber", needs_revision: "amber", cancelled: "neutral" } as const satisfies Record<TaskStatus, string>;
export const statusMeta = (s: TaskStatus) => ({ label: TASK_STATUS_LABELS[s], tone: TONES[s] });

/** "12.5" or "40" without trailing zeros. */
export const qty = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(3).replace(/\.?0+$/, ""));

export const todayIso = () => todayIn();

/** "2 working days after Footings finishes". */
export function linkText(d: { name: string; type: DependencyType; offsetDays: number }) {
  const gap = d.offsetDays ? `${d.offsetDays} working ${d.offsetDays === 1 ? "day" : "days"} ` : "";
  return `${gap}after ${d.name} ${d.type === "fs" ? "finishes" : "starts"}`;
}
