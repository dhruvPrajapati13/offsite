"use client";

import { useParams } from "next/navigation";
import { can, isSiteStaff, projectPermissions, type ActionKey, type MeCompany, type ModuleKey } from "@offsite/shared";
import { useAuth } from "./auth";

/** The company named by the current URL (/c/[companyId]/...). */
export function useCompany(): MeCompany | null {
  const { me } = useAuth();
  const params = useParams<{ companyId?: string }>();
  return me?.companies.find((c) => c.id === params.companyId) ?? null;
}

export function useCompanyId(): string {
  const params = useParams<{ companyId: string }>();
  return params.companyId;
}

/** Whether this person is a Supervisor, who gets the short money menu and forms. The API holds them to the same. */
export function useSiteStaff(): boolean {
  const company = useCompany();
  return !!company && isSiteStaff(company.role);
}

/** UI-side permission check. The API enforces the same rules. */
export function usePermission(module: ModuleKey, action: ActionKey = "view"): boolean {
  const company = useCompany();
  const { projectId } = useParams<{ projectId?: string }>();
  if (!company) return false;
  const sections = projectId ? company.projectSections?.[projectId] : undefined;
  return company.role.isAdmin || can(projectPermissions(company.role.permissions, sections), module, action);
}
