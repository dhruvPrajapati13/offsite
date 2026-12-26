"use client";

import { useParams, usePathname, useRouter, useSearchParams } from "next/navigation";
import { usePermission } from "@/lib/company";
import { RequirePermission } from "@/components/common/guard";
import { segItem, segTrack } from "@/components/ui/misc";
import { ProformasView } from "@/features/boq/proformas-view";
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

const VIEWS = [
  { key: null, label: "Transactions" },
  { key: "proformas", label: "Proforma Invoices" },
  { key: "requests", label: "Payment Requests" },
];

/** The project's transactions; with `?view=proformas` its proforma invoices, and with `?view=requests` its payment requests. */
function ProjectMoney() {
  const { projectId } = useParams<{ projectId: string }>();
  const param = useSearchParams().get("view");
  const view = VIEWS.some((v) => v.key === param) ? param : null;
  const pathname = usePathname();
  const router = useRouter();
  return (
    <div className="space-y-5">
      <div className={segTrack} role="tablist" aria-label="Transactions, proforma invoices and payment requests">
        {VIEWS.map((v) => (
          <button key={v.label} type="button" role="tab" aria-selected={view === v.key} className={segItem(view === v.key)} onClick={() => router.replace(v.key ? `${pathname}?view=${v.key}` : pathname, { scroll: false })}>
            {v.label}
          </button>
        ))}
      </div>
      {view === "proformas" ? <ProformasView projectId={projectId} /> : view === "requests" ? <PaymentRequestsView projectId={projectId} /> : <TransactionsView scope={{ projectId }} />}
    </div>
  );
}
