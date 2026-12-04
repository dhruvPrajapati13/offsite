"use client";

import type { ReactNode } from "react";
import { ShieldAlert } from "lucide-react";
import type { ActionKey, ModuleKey } from "@offsite/shared";
import { usePermission } from "@/lib/company";
import { Card, EmptyState } from "@/components/ui/misc";

/** Renders children only if the member's role allows the action; otherwise a friendly notice. */
export function RequirePermission({ module, action = "view", children }: { module: ModuleKey; action?: ActionKey; children: ReactNode }) {
  const allowed = usePermission(module, action);
  if (allowed) return <>{children}</>;
  return (
    <Card>
      <EmptyState icon={<ShieldAlert className="h-5 w-5" />} title="You don't have access to this">
        Ask your company Admin to update your role if you need it.
      </EmptyState>
    </Card>
  );
}
