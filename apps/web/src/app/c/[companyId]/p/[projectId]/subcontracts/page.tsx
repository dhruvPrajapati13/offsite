"use client";

import { useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { HardHat, Plus } from "lucide-react";
import { round2 } from "@offsite/shared";
import { usePermission } from "@/lib/company";
import { formatDate, formatINR, formatINRShort } from "@/lib/format";
import { RequirePermission } from "@/components/common/guard";
import { Button } from "@/components/ui/button";
import { Card, EmptyState, ErrorState, ProgressBar, segItem, segTrack, Spinner } from "@/components/ui/misc";
import { Figure } from "@/features/boq/bits";
import { useWorkOrders } from "@/features/orders/api";
import { OrderBadge } from "@/features/orders/bits";
import { WorkOrderFormDrawer } from "@/features/orders/work-order-form";

export default function SubcontractsPage() {
  return <RequirePermission module="subcontracts"><Subcontracts /></RequirePermission>;
}

function Subcontracts() {
  const { companyId, projectId } = useParams<{ companyId: string; projectId: string }>();
  const router = useRouter();
  const canCreate = usePermission("subcontracts", "create");
  const [tab, setTab] = useState<"open" | "all">("open");
  const [adding, setAdding] = useState(false);
  const orders = useWorkOrders(projectId);
  const base = `/c/${companyId}/p/${projectId}/subcontracts`;

  if (orders.isLoading) return <Spinner label="Loading work orders" />;
  if (orders.error || !orders.data) return <ErrorState error={orders.error} onRetry={() => orders.refetch()} />;
  const running = orders.data.filter((o) => o.status === "open");
  const rows = tab === "open" ? running : orders.data;
  const live = orders.data.filter((o) => o.status !== "cancelled" && o.approvalStatus === "approved");
  const sum = (k: "value" | "workDone" | "billed") => round2(live.reduce((s, o) => s + (o[k] ?? 0), 0));
  const unbilled = round2(sum("workDone") - sum("billed"));

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className={segTrack} role="tablist" aria-label="Work orders">
          {([["open", `Open (${running.length})`], ["all", "All"]] as const).map(([k, label]) => (
            <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={segItem(tab === k)}>{label}</button>
          ))}
        </div>
        {canCreate && <Button className="phone:w-full" onClick={() => setAdding(true)}><Plus className="h-4 w-4" /> New work order</Button>}
      </div>
      {orders.data.some((o) => o.value !== null) && (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Figure label="Given to subcontractors" value={formatINRShort(sum("value"))} hint="Approved orders, before GST" />
          <Figure label="Work measured" value={formatINRShort(sum("workDone"))} hint={sum("value") ? `${((sum("workDone") / sum("value")) * 100).toFixed(1)}% of the value` : undefined} />
          <Figure label="Billed" value={formatINRShort(sum("billed"))} hint="Before GST" />
          <Figure label="Measured, not billed" value={formatINRShort(unbilled)} hint={unbilled < 0 ? "Billed ahead of the work" : undefined} tone={unbilled < 0 ? "red" : undefined} />
        </div>
      )}
      <Card>
        {!rows.length ? (
          <EmptyState icon={<HardHat />} title={orders.data.length ? "No open work orders" : "No work orders yet"}>
            Give work to a subcontractor with quantities and rates, measure what they finish, and bill it with retention.
          </EmptyState>
        ) : (
          <ul className="divide-y divide-line">
            {rows.map((o) => (
              <li key={o.id}>
                <Link href={`${base}/${o.id}`} className="grid gap-3 px-5 py-4 hover:bg-surface/70 phone:grid-cols-[1fr_auto] phone:items-end phone:gap-2 phone:px-4 phone:py-3 md:grid-cols-[1fr_auto_auto] md:items-center">
                  <div className="min-w-0 phone:col-span-2">
                    <p className="flex flex-wrap items-center gap-2 font-medium">{o.title} <OrderBadge order={o} /></p>
                    <p className="mt-0.5 text-xs text-muted">{o.party.name} · {o.number} · {formatDate(o.date)}{o.endDate ? ` · finish by ${formatDate(o.endDate)}` : ""}</p>
                  </div>
                  <div className="text-xs text-muted">Measured<ProgressBar value={o.progress} /></div>
                  {o.value !== null && <p className="num font-semibold md:w-36 md:text-right">{formatINR(o.value)}</p>}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Card>
      {adding && <WorkOrderFormDrawer projectId={projectId} onClose={() => setAdding(false)} onSaved={(id) => router.push(`${base}/${id}`)} />}
    </div>
  );
}
