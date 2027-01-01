"use client";

import { useParams } from "next/navigation";
import { can, projectPermissions, SUPERVISOR_ROLE, type ActionKey, type MeCompany, type ModuleKey } from "@offsite/shared";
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

/** UI-side permission check. The API enforces the same rules. */
export function usePermission(module: ModuleKey, action: ActionKey = "view"): boolean {
  const company = useCompany();
  const { projectId } = useParams<{ projectId?: string }>();
  if (!company) return false;
  const sections = projectId ? company.projectSections?.[projectId] : undefined;
  return company.role.isAdmin || can(projectPermissions(company.role.permissions, sections), module, action);
}

export function useProjectFinanceOnly() {
  const role = useCompany()?.role;
  return !role?.isAdmin && role?.key === SUPERVISOR_ROLE;
}
