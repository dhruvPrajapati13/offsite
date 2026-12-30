"use client";

import { useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { Plus, ShoppingCart } from "lucide-react";
import { round2 } from "@offsite/shared";
import { usePermission } from "@/lib/company";
import { formatDate, formatINR, formatINRShort } from "@/lib/format";
import { RequirePermission } from "@/components/common/guard";
import { Button } from "@/components/ui/button";
import { Card, EmptyState, ErrorState, ProgressBar, segItem, segTrack, Spinner } from "@/components/ui/misc";
import { Figure } from "@/features/boq/bits";
import { usePurchaseOrders } from "@/features/orders/api";
import { OrderBadge } from "@/features/orders/bits";
import { PurchaseOrderFormDrawer } from "@/features/orders/purchase-order-form";

export default function PurchaseOrdersPage() {
  return <RequirePermission module="purchasing"><PurchaseOrders /></RequirePermission>;
}

function PurchaseOrders() {
  const { companyId, projectId } = useParams<{ companyId: string; projectId: string }>();
  const router = useRouter();
  const canCreate = usePermission("purchasing", "create");
  const [tab, setTab] = useState<"open" | "all">("open");
  const [adding, setAdding] = useState(false);
  const orders = usePurchaseOrders(projectId);
  const base = `/c/${companyId}/p/${projectId}/purchase-orders`;

  if (orders.isLoading) return <Spinner label="Loading purchase orders" />;
  if (orders.error || !orders.data) return <ErrorState error={orders.error} onRetry={() => orders.refetch()} />;
  const running = orders.data.filter((o) => o.status === "open");
  const rows = tab === "open" ? running : orders.data;
  const live = orders.data.filter((o) => o.status !== "cancelled" && o.approvalStatus === "approved");
  const sum = (k: "total" | "billed") => round2(live.reduce((s, o) => s + (o[k] ?? 0), 0));
  const money = orders.data.some((o) => o.total !== null);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className={segTrack} role="tablist" aria-label="Purchase orders">
          {([["open", `Open (${running.length})`], ["all", "All"]] as const).map(([k, label]) => (
            <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={segItem(tab === k)}>{label}</button>
          ))}
        </div>
        {canCreate && <Button className="phone:w-full" onClick={() => setAdding(true)}><Plus className="h-4 w-4" /> New purchase order</Button>}
      </div>
      {money && (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Figure label="Ordered" value={formatINRShort(sum("total"))} hint="Approved orders, with GST" />
          <Figure label="Billed" value={formatINRShort(sum("billed"))} hint="Against these orders, before GST" />
          <Figure label="Still to receive" value={String(live.filter((o) => o.status === "open" && o.received < 100).length)} hint="Open orders" />
          <Figure label="Waiting for approval" value={String(running.filter((o) => o.approvalStatus === "pending").length)} />
        </div>
      )}
      <Card>
        {!rows.length ? (
          <EmptyState icon={<ShoppingCart />} title={orders.data.length ? "No open orders" : "No purchase orders yet"}>
            Order materials here or from approved requests in the Material tab. Goods and bills are then checked against the order.
          </EmptyState>
        ) : (
          <ul className="divide-y divide-line">
            {rows.map((o) => (
              <li key={o.id}>
                <Link href={`${base}/${o.id}`} className="grid gap-3 px-5 py-4 hover:bg-surface/70 phone:grid-cols-[1fr_auto] phone:items-end phone:gap-2 phone:px-4 phone:py-3 md:grid-cols-[1fr_auto_auto] md:items-center">
                  <div className="min-w-0 phone:col-span-2">
                    <p className="flex flex-wrap items-center gap-2 font-medium">{o.vendor.name} <OrderBadge order={o} done={o.received >= 100} /></p>
                    <p className="mt-0.5 text-xs text-muted">{o.number} · {formatDate(o.date)} · {o.itemCount} item{o.itemCount === 1 ? "" : "s"}{o.deliveryDate ? ` · deliver by ${formatDate(o.deliveryDate)}` : ""}</p>
                  </div>
                  <div className="text-xs text-muted">Received<ProgressBar value={o.received} /></div>
                  {o.total !== null && <p className="num font-semibold md:w-36 md:text-right">{formatINR(o.total)}</p>}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Card>
      {adding && <PurchaseOrderFormDrawer projectId={projectId} onClose={() => setAdding(false)} onSaved={(id) => router.push(`${base}/${id}`)} />}
    </div>
  );
}
