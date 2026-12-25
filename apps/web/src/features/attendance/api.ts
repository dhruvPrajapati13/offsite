"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { AttendanceStatus } from "@offsite/shared";
import { api } from "@/lib/api";
import { useCompanyId } from "@/lib/company";

export interface Worker {
  version: number;
  id: string;
  name: string;
  phone: string | null;
  trade: string | null;
  dailyWage: number;
  overtimeRate: number;
  contractor: { id: string; name: string } | null;
}

export interface CompanyWorker extends Worker {
  projectCount: number;
}

export interface AttendanceRow {
  worker: Worker;
  status: AttendanceStatus | null;
  overtimeHours: number;
  wage: number;
  /** The task worked on, for its labour use. */
  task: { id: string; name: string } | null;
  markedElsewhere: { id: string; name: string } | null;
  /** On a labour contractor's bill, so it can't be changed until that bill is deleted. */
  billed: boolean;
}

export interface AttendanceDay {
  date: string;
  rows: AttendanceRow[];
  totals: { workers: number; present: number; halfDay: number; absent: number; unmarked: number; wages: number };
}

export interface AttendanceSummary {
  from: string;
  to: string;
  workers: { worker: Worker; present: number; halfDay: number; absent: number; overtimeHours: number; wages: number }[];
  contractors: { id: string | null; name: string; workers: number; manDays: number; wages: number }[];
  daily: { date: string; manDays: number }[];
  totals: { manDays: number; overtimeHours: number; wages: number };
}

const base = (companyId: string, projectId: string) => `/companies/${companyId}/projects/${projectId}`;

export function useAttendanceDay(projectId: string, date: string) {
  const companyId = useCompanyId();
  return useQuery({
    queryKey: ["attendance", companyId, projectId, "day", date],
    queryFn: () => api<AttendanceDay>(`${base(companyId, projectId)}/attendance?date=${date}`),
  });
}

export function useAttendanceSummary(projectId: string, from: string, to: string, enabled: boolean) {
  const companyId = useCompanyId();
  return useQuery({
    queryKey: ["attendance", companyId, projectId, "summary", from, to],
    queryFn: () => api<AttendanceSummary>(`${base(companyId, projectId)}/attendance/summary?from=${from}&to=${to}`),
    enabled,
  });
}

export function useProjectWorkers(projectId: string) {
  const companyId = useCompanyId();
  return useQuery({
    queryKey: ["attendance", companyId, projectId, "workers"],
    queryFn: () => api<Worker[]>(`${base(companyId, projectId)}/workers`),
  });
}

export function useCompanyWorkers(enabled: boolean) {
  const companyId = useCompanyId();
  return useQuery({
    queryKey: ["workers", companyId],
    queryFn: () => api<CompanyWorker[]>(`/companies/${companyId}/workers`),
    enabled,
  });
}

/** Refreshes attendance, worker lists and project overview numbers. */
export function useInvalidateAttendance() {
  const qc = useQueryClient();
  const companyId = useCompanyId();
  return () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: ["attendance", companyId] }),
      qc.invalidateQueries({ queryKey: ["workers", companyId] }),
      qc.invalidateQueries({ queryKey: ["projects", companyId] }),
    ]);
}

/** Local calendar date as YYYY-MM-DD. */
export function localIso(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function shiftIso(iso: string, days: number) {
  const d = new Date(`${iso}T00:00:00`);
  d.setDate(d.getDate() + days);
  return localIso(d);
}
