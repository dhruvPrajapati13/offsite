"use client";

import { useParams } from "next/navigation";
import { usePermission } from "@/lib/company";
import { RequirePermission } from "@/components/common/guard";
import { TransactionsView } from "@/features/transactions/transactions-view";

export default function TransactionsTab() {
  const { projectId } = useParams<{ projectId: string }>();
  const canView = usePermission("finance", "view");
  const canCreate = usePermission("finance", "create");
  // Members with only "create" (e.g. site engineers) still see the entries they added.
  if (!canView && canCreate) return <TransactionsView scope={{ projectId }} />;
  return (
    <RequirePermission module="finance">
      <TransactionsView scope={{ projectId }} />
    </RequirePermission>
  );
}
