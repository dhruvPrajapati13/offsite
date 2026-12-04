"use client";

import { useParams } from "next/navigation";
import { can, type ActionKey, type MeCompany, type ModuleKey } from "@offsite/shared";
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
  if (!company) return false;
  return company.role.isAdmin || can(company.role.permissions, module, action);
}
