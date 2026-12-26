"use client";

import { useParams, usePathname, useRouter, useSearchParams } from "next/navigation";
import { usePermission } from "@/lib/company";
import { RequirePermission } from "@/components/common/guard";
import { segItem, segTrack } from "@/components/ui/misc";
import { PaymentRequestsView } from "@/features/finance/payment-requests-view";
import { TransactionsView } from "@/features/transactions/transactions-view";

export default function TransactionsTab() {
  const canView = usePermission("finance", "view");
  const canCreate = usePermission("finance", "create");
  // Members with only "create" (e.g. site engineers) still see what they added.
  if (!canView && canCreate) return <ProjectMoney />;
  return (
    <RequirePermission module="finance">
      <ProjectMoney />
    </RequirePermission>
  );
}

/** The project's transactions, and with `?view=requests` its payment requests. */
function ProjectMoney() {
  const { projectId } = useParams<{ projectId: string }>();
  const requests = useSearchParams().get("view") === "requests";
  const pathname = usePathname();
  const router = useRouter();
  return (
    <div className="space-y-5">
      <div className={segTrack} role="tablist" aria-label="Transactions and payment requests">
        <button type="button" role="tab" aria-selected={!requests} className={segItem(!requests)} onClick={() => router.replace(pathname, { scroll: false })}>
          Transactions
        </button>
        <button type="button" role="tab" aria-selected={requests} className={segItem(requests)} onClick={() => router.replace(`${pathname}?view=requests`, { scroll: false })}>
          Payment Requests
        </button>
      </div>
      {requests ? <PaymentRequestsView projectId={projectId} /> : <TransactionsView scope={{ projectId }} />}
    </div>
  );
}
