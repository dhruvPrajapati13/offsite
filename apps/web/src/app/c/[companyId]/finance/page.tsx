"use client";

import { useParams, useRouter } from "next/navigation";
import { useEffect } from "react";
import { usePermission } from "@/lib/company";

/** Finance opens on Party. Members who can only enter money land on their payment requests, and petty cash holders on their petty cash. */
export default function FinancePage() {
  const { companyId } = useParams<{ companyId: string }>();
  const router = useRouter();
  const canView = usePermission("finance", "view");
  const canCreate = usePermission("finance", "create");
  const tab = canView ? "parties" : canCreate ? "payment-requests" : "my-petty-cash";
  useEffect(() => {
    router.replace(`/c/${companyId}/finance/${tab}`);
  }, [companyId, router, tab]);
  return null;
}
