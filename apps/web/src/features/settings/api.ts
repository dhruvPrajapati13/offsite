"use client";

import { useQuery } from "@tanstack/react-query";
import type { Paginated, ProjectListItem, PendingInvitation, PermissionMatrix, ProjectSections, WorkflowControls } from "@offsite/shared";
import { api } from "@/lib/api";
import { useCompanyId } from "@/lib/company";

export type MasterKind = "branches" | "departments" | "units";
export interface MasterRow {
  id: string;
  name: string;
  address?: string | null;
  code?: string;
  symbol?: string;
}

export function useMasters(kind: MasterKind) {
  const companyId = useCompanyId();
  return useQuery({
    queryKey: ["masters", companyId, kind],
    queryFn: () => api<MasterRow[]>(`/companies/${companyId}/masters/${kind}`),
    staleTime: 5 * 60_000,
  });
}

export interface CompanyProfile {
  version: number;
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  address: string | null;
  gstin: string | null;
  pan: string | null;
  seatLimit: number;
  seatsUsed: number;
  logoUrl: string | null;
  signatureUrl: string | null;
  stampUrl: string | null;
}

export function useCompanyProfile() {
  const companyId = useCompanyId();
  return useQuery({ queryKey: ["company", companyId], queryFn: () => api<CompanyProfile>(`/companies/${companyId}`) });
}

/** How strict the company is about entries past a limit. Every member may read it, so forms can ask for what is required. */
export function useWorkflowControls() {
  const companyId = useCompanyId();
  return useQuery({ queryKey: ["workflow-controls", companyId], queryFn: () => api<WorkflowControls>(`/companies/${companyId}/workflow-controls`), staleTime: 60_000 });
}

/** People invited by mail who haven't joined yet. */
export function useInvitations() {
  const companyId = useCompanyId();
  return useQuery({ queryKey: ["invitations", companyId], queryFn: () => api<PendingInvitation[]>(`/companies/${companyId}/members/invitations`) });
}

export interface RoleRow {
  version: number;
  id: string;
  key: string | null;
  name: string;
  isAdmin: boolean;
  isSystem: boolean;
  permissions: PermissionMatrix;
  memberCount: number;
}

export function useRoles() {
  const companyId = useCompanyId();
  return useQuery({ queryKey: ["roles", companyId], queryFn: () => api<RoleRow[]>(`/companies/${companyId}/roles`) });
}

/** Role names only; readable by every member (useRoles needs Settings). */
export function useRoleOptions() {
  const companyId = useCompanyId();
  return useQuery({
    queryKey: ["roles", companyId, "options"],
    queryFn: () => api<{ id: string; name: string }[]>(`/companies/${companyId}/roles/options`),
    staleTime: 60_000,
  });
}

export interface MemberRow {
  id: string;
  userId: string;
  name: string;
  email: string;
  phone: string | null;
  role: { id: string; name: string; isAdmin: boolean };
  department: { id: string; name: string } | null;
  allProjects: boolean;
  projectIds: string[];
  projectSections: ProjectSections;
  isYou: boolean;
  joinedAt: string;
}

export function useMembers() {
  const companyId = useCompanyId();
  return useQuery({ queryKey: ["members", companyId], queryFn: () => api<MemberRow[]>(`/companies/${companyId}/members`) });
}

export interface DirectoryRow {
  id: string;
  name: string;
  email: string;
  roleId: string;
  roleName: string;
  allProjects: boolean;
}

export function useDirectory() {
  const companyId = useCompanyId();
  return useQuery({
    queryKey: ["members", companyId, "directory"],
    queryFn: () => api<DirectoryRow[]>(`/companies/${companyId}/members/directory`),
  });
}

export function useAllProjects() {
  const companyId = useCompanyId();
  return useQuery({
    queryKey: ["projects", companyId, "all-for-access"],
    queryFn: async () => {
      async function load(status: string) {
        const rows: ProjectListItem[] = [];
        for (let page = 1; ; page++) {
          const data = await api<Paginated<ProjectListItem>>(`/companies/${companyId}/projects?pageSize=200&page=${page}${status}`);
          rows.push(...data.items);
          if (!data.items.length || rows.length >= data.total) return rows;
        }
      }
      const groups = await Promise.all([load(""), load("&status=archived")]);
      return groups.flat().sort((a, b) => a.name.localeCompare(b.name));
    },
  });
}
