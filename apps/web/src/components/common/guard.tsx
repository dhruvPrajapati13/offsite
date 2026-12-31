"use client";

import type { ReactNode } from "react";
import { ShieldAlert } from "lucide-react";
import type { ActionKey, ModuleKey } from "@offsite/shared";
import { useCompany, usePermission } from "@/lib/company";
import { Card, EmptyState } from "@/components/ui/misc";

/** Renders children only if the member's role allows the action; otherwise a friendly notice. */
export function RequirePermission({ module, action = "view", projectList, children }: { module: ModuleKey; action?: ActionKey; projectList?: boolean; children: ReactNode }) {
  const company = useCompany();
  return usePermission(module, action) || (projectList && Object.keys(company?.projectSections ?? {}).length > 0) ? children : <AccessDenied />;
}

export function RequireAdmin({ children }: { children: ReactNode }) {
  return useCompany()?.role.isAdmin ? children : <AccessDenied />;
}

export function AccessDenied() {
  return (
    <Card>
      <EmptyState icon={<ShieldAlert className="h-5 w-5" />} title="You don't have access to this">
        Ask your company Admin to update your role if you need it.
      </EmptyState>
    </Card>
  );
}
