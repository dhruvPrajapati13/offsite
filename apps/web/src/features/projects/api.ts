"use client";

import { keepPreviousData, queryOptions, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { Paginated, ProjectListItem, ProjectStatus } from "@offsite/shared";
import { api } from "@/lib/api";
import { useCompanyId } from "@/lib/company";

export interface ProjectFilters {
  search?: string;
  status?: ProjectStatus | "";
  stage?: string;
  category?: string;
  page?: number;
}

export interface ProjectDetail extends ProjectListItem {
  version: number;
  clientName: string | null;
  latitude: number | null;
  longitude: number | null;
  siteRadiusM: number | null;
  estimatedBudget: number | null;
  branch: { id: string; name: string } | null;
  createdAt: string;
  team: { memberId: string; name: string; email: string; roleName: string }[];
}

export function toQuery(filters: ProjectFilters) {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(filters)) if (v !== undefined && v !== "") params.set(k, String(v));
  return params.toString();
}

export function useProjects(filters: ProjectFilters) {
  const companyId = useCompanyId();
  return useQuery({
    queryKey: ["projects", companyId, filters],
    queryFn: () => api<Paginated<ProjectListItem>>(`/companies/${companyId}/projects?${toQuery({ pageSize: 50, ...filters } as ProjectFilters)}`),
    placeholderData: keepPreviousData,
  });
}

export function useProjectSummary() {
  const companyId = useCompanyId();
  return useQuery({
    queryKey: ["projects", companyId, "summary"],
    queryFn: () =>
      api<{ pendingApprovals: number; activeProjects: number; onHoldProjects: number; completedProjects: number }>(
        `/companies/${companyId}/projects/summary`,
      ),
  });
}

export const projectQuery = (companyId: string, projectId: string) =>
  queryOptions({
    queryKey: ["projects", companyId, "detail", projectId],
    queryFn: () => api<ProjectDetail>(`/companies/${companyId}/projects/${projectId}`),
  });

export function useProject(projectId: string) {
  return useQuery({ ...projectQuery(useCompanyId(), projectId), enabled: !!projectId });
}

/** People who can be assigned to-dos and tasks on the project. */
export function useProjectAssignees(projectId: string) {
  const companyId = useCompanyId();
  return useQuery({
    queryKey: ["projects", companyId, "assignees", projectId],
    queryFn: () => api<{ memberId: string; name: string; roleName: string }[]>(`/companies/${companyId}/projects/${projectId}/assignees`),
    staleTime: 60_000,
  });
}

/** Invalidates every project query for the company after a change. */
export function useInvalidateProjects() {
  const qc = useQueryClient();
  const companyId = useCompanyId();
  return () => qc.invalidateQueries({ queryKey: ["projects", companyId] });
}

export function useProjectMutation<TVars>(fn: (companyId: string, vars: TVars) => Promise<unknown>) {
  const companyId = useCompanyId();
  const invalidate = useInvalidateProjects();
  return useMutation({ mutationFn: (vars: TVars) => fn(companyId, vars), onSuccess: invalidate });
}

export const projectActions = {
  pin: (companyId: string, { id, pinned }: { id: string; pinned: boolean }) =>
    api(`/companies/${companyId}/projects/${id}/pin`, { method: pinned ? "DELETE" : "POST" }),
  setStatus: (companyId: string, { id, status }: { id: string; status: ProjectStatus }) =>
    api(`/companies/${companyId}/projects/${id}/status`, { method: "PATCH", body: { status } }),
  remove: (companyId: string, { id }: { id: string }) => api(`/companies/${companyId}/projects/${id}`, { method: "DELETE" }),
};
