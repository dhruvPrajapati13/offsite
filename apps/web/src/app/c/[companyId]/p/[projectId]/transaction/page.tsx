"use client";

import dynamic from "next/dynamic";
import { useParams, usePathname, useRouter, useSearchParams } from "next/navigation";
import { usePermission, useSiteStaff } from "@/lib/company";
import { loadPart } from "@/lib/load-part";
import { cn } from "@/lib/utils";
import { RequirePermission } from "@/components/common/guard";
import { segItem, segTrack, Spinner } from "@/components/ui/misc";
import { TransactionsView } from "@/features/transactions/transactions-view";

// Loaded when their tab is opened.
const loading = () => <Spinner />;
const ProformasView = dynamic(() => loadPart(() => import("@/features/boq/proformas-view")).then((m) => m.ProformasView), { ssr: false, loading });
const PaymentRequestsView = dynamic(() => loadPart(() => import("@/features/finance/payment-requests-view")).then((m) => m.PaymentRequestsView), { ssr: false, loading });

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
  // Proforma invoices are the office's; a Supervisor has the other two.
  const site = useSiteStaff();
  const views = VIEWS.filter((v) => !site || v.key !== "proformas");
  const view = views.some((v) => v.key === param) ? param : null;
  const pathname = usePathname();
  const router = useRouter();
  return (
    <div className="space-y-5">
      <div className={cn(segTrack, "phone:w-full")} role="tablist" aria-label={views.map((v) => v.label).join(", ")}>
        {views.map((v) => (
          <button key={v.label} type="button" role="tab" aria-selected={view === v.key} className={segItem(view === v.key, "phone:flex-1 phone:px-1.5 phone:py-1 phone:text-[13px] phone:leading-4 phone:whitespace-normal")} onClick={() => router.replace(v.key ? `${pathname}?view=${v.key}` : pathname, { scroll: false })}>
            {v.label}
          </button>
        ))}
      </div>
      {view === "proformas" ? <ProformasView projectId={projectId} /> : view === "requests" ? <PaymentRequestsView projectId={projectId} /> : <TransactionsView scope={{ projectId }} />}
    </div>
  );
}
