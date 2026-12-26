"use client";

import { ProformasView } from "@/features/boq/proformas-view";
import { usePermission } from "@/lib/company";
import { RequirePermission } from "@/components/common/guard";

/** Proforma invoices of every project the member can open. They hold sale values, so project finance is needed too. */
export default function FinanceProformasPage() {
  const canCreate = usePermission("finance", "create");
  if (canCreate) return <ProformasView />;
  return (
    <RequirePermission module="finance">
      <ProformasView />
    </RequirePermission>
  );
}
