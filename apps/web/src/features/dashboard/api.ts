"use client";

import { keepPreviousData, queryOptions, useQuery } from "@tanstack/react-query";
import type { CompanyDashboard, ProjectDashboard } from "@offsite/shared";
import { api } from "@/lib/api";
import { useCompanyId } from "@/lib/company";

export interface DashboardFilters {
  from: string;
  to: string;
  projectId: string;
  branchId: string;
}

export function useCompanyDashboard(f: DashboardFilters) {
  const companyId = useCompanyId();
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(f)) if (v) params.set(k, v);
  return useQuery({
    // Lives under "projects" so changes anywhere in projects refresh it too.
    queryKey: ["projects", companyId, "dashboard", f],
    queryFn: () => api<CompanyDashboard>(`/companies/${companyId}/dashboard?${params}`),
    placeholderData: keepPreviousData,
  });
}

export const projectDashboardQuery = (companyId: string, projectId: string) =>
  queryOptions({
    queryKey: ["projects", companyId, "project-dashboard", projectId],
    queryFn: () => api<ProjectDashboard>(`/companies/${companyId}/projects/${projectId}/dashboard`),
  });

export const useProjectDashboard = (projectId: string) => useQuery(projectDashboardQuery(useCompanyId(), projectId));

/** Local-calendar "YYYY-MM-DD". */
export function isoLocal(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export const RANGE_PRESETS = [
  { key: "month", label: "This month" },
  { key: "3m", label: "Last 3 months" },
  { key: "6m", label: "Last 6 months" },
  { key: "fy", label: "This financial year" },
  { key: "custom", label: "Custom range" },
] as const;
export type RangePreset = (typeof RANGE_PRESETS)[number]["key"];

/** From/to for a preset. Months count whole calendar months including this one; the financial year runs Apr–Mar. */
export function presetRange(preset: Exclude<RangePreset, "custom">): { from: string; to: string } {
  const now = new Date();
  const to = isoLocal(now);
  const monthsBack = preset === "month" ? 0 : preset === "3m" ? 2 : 5;
  if (preset === "fy") {
    const fyStart = now.getMonth() >= 3 ? now.getFullYear() : now.getFullYear() - 1;
    return { from: `${fyStart}-04-01`, to };
  }
  return { from: isoLocal(new Date(now.getFullYear(), now.getMonth() - monthsBack, 1)), to };
}

/** "2026-12-04" → "4 Dec" for day axes. */
export function shortDay(iso: string) {
  const [, m, d] = iso.split("-").map(Number);
  return `${d} ${["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][m - 1]}`;
}
