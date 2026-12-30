"use client";

import { useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { ArrowLeft, PackageCheck, Pencil, Printer } from "lucide-react";
import { toast } from "sonner";
import { amountInWords, type OrderStatus } from "@offsite/shared";
import { api } from "@/lib/api";
import { useCompanyId, usePermission } from "@/lib/company";
import { formatDate, formatINR } from "@/lib/format";
import { RequirePermission } from "@/components/common/guard";
import { PrintSheet, SheetParty } from "@/components/common/print-sheet";
import { Button } from "@/components/ui/button";
import { ErrorState, RowMenu, Spinner } from "@/components/ui/misc";
import { ConfirmDialog } from "@/components/ui/overlay";
import { ApprovalBadge, ApprovalPanel } from "@/features/approvals/components";
import { HistoryPanel } from "@/features/audit/history";
import { fmtQty } from "@/features/boq/bits";
import { ReceivedFormDrawer } from "@/features/materials/received-form";
import { ordersBase, useInvalidateOrders, usePurchaseOrder } from "@/features/orders/api";
import { ORDER_ACTIONS, OrderBadge } from "@/features/orders/bits";
import { OrderTotals, PurchaseOrderFormDrawer } from "@/features/orders/purchase-order-form";
import { useProject } from "@/features/projects/api";
import { AttachmentList } from "@/features/site/attachments";

export default function PurchaseOrderPage() {
  return <RequirePermission module="purchasing"><OrderView /></RequirePermission>;
}

function OrderView() {
  const { projectId, orderId } = useParams<{ projectId: string; orderId: string }>();
  const companyId = useCompanyId();
  const query = usePurchaseOrder(projectId, orderId);
  const project = useProject(projectId);
  const invalidate = useInvalidateOrders();
  const canEdit = usePermission("purchasing", "edit");
  const canReceive = usePermission("project", "edit");
  const [open, setOpen] = useState<null | "edit" | "receive" | OrderStatus>(null);
  const [busy, setBusy] = useState(false);

  if (query.isLoading) return <Spinner label="Loading order" />;
  if (query.error || !query.data) return <ErrorState error={query.error} onRetry={() => query.refetch()} />;
  const o = query.data;
  const running = o.status === "open";
  const approved = o.approvalStatus === "approved";
  const left = o.lines.filter((l) => l.received < l.quantity);
  const started = o.lines.some((l) => l.received > 0 || l.billed > 0);
  const action = open === "closed" || open === "cancelled" || open === "open" ? open : null;

  async function setStatus(status: OrderStatus) {
    setBusy(true);
    try {
      await api(`${ordersBase(companyId, projectId, "purchase-orders")}/${o.id}/status`, { method: "POST", body: { status } });
      await invalidate();
      toast.success(ORDER_ACTIONS[status].done);
      setOpen(null);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto max-w-5xl space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link href={`/c/${companyId}/p/${projectId}/purchase-orders`} className="inline-flex items-center gap-1 text-xs text-muted hover:text-text"><ArrowLeft className="h-3.5 w-3.5" /> All purchase orders</Link>
        <div className="flex flex-wrap items-center gap-2 phone:w-full phone:[&>button]:grow">
          {running && approved && canReceive && left.length > 0 && <Button onClick={() => setOpen("receive")}><PackageCheck className="h-4 w-4" /> Receive goods</Button>}
          {running && canEdit && <Button variant="secondary" onClick={() => setOpen("edit")}><Pencil className="h-4 w-4" /> Edit</Button>}
          <Button variant="secondary" onClick={() => window.print()}><Printer className="h-4 w-4" /> Print or save as PDF</Button>
          <RowMenu
            items={[
              { label: "Close order", hidden: !canEdit || !running || !approved, onClick: () => setOpen("closed") },
              { label: "Reopen order", hidden: !canEdit || o.status !== "closed", onClick: () => setOpen("open") },
              { label: "Cancel order", danger: true, hidden: !canEdit || !running || started, onClick: () => setOpen("cancelled") },
            ]}
          />
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-x-6 gap-y-2 rounded-2xl border border-line bg-white px-5 py-3.5 text-sm shadow-xs phone:px-4">
        <OrderBadge order={o} done={o.received >= 100} />
        <span className="text-muted">Received <strong className="num text-text">{Math.round(o.received)}%</strong></span>
        {o.billed !== null && <span className="text-muted">Billed before GST <strong className="num text-text">{formatINR(o.billed, true)}</strong></span>}
        {o.deliveryDate && <span className="text-muted">Deliver by <strong className="text-text">{formatDate(o.deliveryDate)}</strong></span>}
      </div>

      <PrintSheet title="Purchase order" number={o.number} meta={formatDate(o.date)} signature={approved}>
        <section className="grid gap-4 py-5 sm:grid-cols-2">
          <SheetParty label="To" name={o.vendor.name} address={o.vendor.address} gstin={o.vendor.gstin} phone={o.vendor.phone} />
          <SheetParty right label="Deliver to" name={project.data?.name} address={[o.deliverTo ?? project.data?.address, o.deliveryDate && `By ${formatDate(o.deliveryDate)}`].filter(Boolean).join("\n")} />
        </section>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[680px] print:min-w-0">
            <thead>
              <tr className="border-y border-line-strong text-left text-xs text-muted">
                <th className="py-2 pr-2 font-medium">#</th>
                <th className="px-2 py-2 font-medium">Material</th>
                <th className="px-2 py-2 text-right font-medium">Quantity</th>
                <th className="px-2 py-2 text-right font-medium print:hidden">Received</th>
                <th className="px-2 py-2 text-right font-medium print:hidden">Billed</th>
                {o.totals && <><th className="px-2 py-2 text-right font-medium">Rate</th><th className="px-2 py-2 text-right font-medium">GST</th><th className="py-2 pl-2 text-right font-medium">Amount</th></>}
              </tr>
            </thead>
            <tbody>
              {o.lines.map((l, i) => (
                <tr key={l.id} className="border-b border-line align-top">
                  <td className="num py-2 pr-2 text-muted">{i + 1}</td>
                  <td className="px-2 py-2">{l.material.name}{l.specs && <span className="block text-xs text-muted">{l.specs}</span>}{l.request && <span className="block text-xs text-muted print:hidden">For {l.request.number}</span>}</td>
                  <td className="num whitespace-nowrap px-2 py-2 text-right font-medium">{fmtQty(l.quantity)} {l.material.unit}</td>
                  <td className={`num px-2 py-2 text-right print:hidden ${l.received > l.quantity ? "text-amber-700" : ""}`}>{fmtQty(l.received)}</td>
                  <td className={`num px-2 py-2 text-right print:hidden ${l.billed > l.received ? "text-amber-700" : ""}`}>{fmtQty(l.billed)}</td>
                  {o.totals && (
                    <>
                      <td className="num px-2 py-2 text-right">{formatINR(l.rate, true)}{l.discount > 0 && <span className="block text-xs text-muted">−{l.discount}%</span>}</td>
                      <td className="num px-2 py-2 text-right">{l.gstRate}%</td>
                      <td className="num py-2 pl-2 text-right">{formatINR(l.amount, true)}</td>
                    </>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="mt-5 grid gap-6 sm:grid-cols-2">
          <div className="space-y-4 text-xs text-muted">
            {o.totals && <p><span className="block">Total in words</span><span className="text-sm text-text">{amountInWords(o.totals.total)}</span></p>}
            {o.terms && <div><p className="font-medium text-text">Terms</p><p className="whitespace-pre-wrap">{o.terms}</p></div>}
          </div>
          {o.totals && <OrderTotals totals={o.totals} />}
        </div>
      </PrintSheet>

      <div className="space-y-5 text-sm">
        <ApprovalPanel docType="purchase_order" docId={o.id} />
        <div className="grid gap-5 sm:grid-cols-2">
          <Linked title="Goods received" empty="Nothing received yet." rows={o.receipts.map((r) => ({ id: r.id, name: r.number ?? "Receipt", date: r.date }))} />
          {o.totals && <Linked title="Bills" empty="Not billed yet. Bill the received goods from Transactions › Unbilled." rows={o.bills.map((b) => ({ id: b.id, name: b.reference ?? "Material purchase", date: b.date, href: `/c/${companyId}/p/${projectId}/transaction?open=${b.id}`, right: <><ApprovalBadge status={b.approvalStatus} /> <span className="num font-medium">{formatINR(b.total, true)}</span></> }))} />}
        </div>
        {o.notes && <p className="rounded-lg bg-surface px-3 py-2 text-muted">{o.notes}</p>}
        {o.attachments.length > 0 && <div><h3 className="mb-2 text-xs font-medium text-muted">Attachments</h3><AttachmentList files={o.attachments} /></div>}
        <HistoryPanel recordId={o.id} />
      </div>

      {open === "edit" && <PurchaseOrderFormDrawer projectId={projectId} order={o} onClose={() => setOpen(null)} />}
      <ReceivedFormDrawer
        open={open === "receive"}
        onClose={() => { setOpen(null); void invalidate(); }}
        projectId={projectId}
        partyId={o.vendor.id}
        initial={left.map((l) => { const remaining = Math.round((l.quantity - l.received) * 1000) / 1000; return { material: l.material, quantity: String(remaining), specs: l.specs, orderLine: { lineId: l.id, number: o.number, remaining } }; })}
      />
      {action && <ConfirmDialog open onClose={() => setOpen(null)} danger={action === "cancelled"} loading={busy} title={ORDER_ACTIONS[action].title} message={ORDER_ACTIONS[action].message} confirmLabel={ORDER_ACTIONS[action].label} onConfirm={() => void setStatus(action)} />}
    </div>
  );
}

function Linked({ title, empty, rows }: { title: string; empty: string; rows: { id: string; name: string; date: string; href?: string; right?: React.ReactNode }[] }) {
  return (
    <section>
      <h3 className="mb-2 text-xs font-medium text-muted">{title}</h3>
      {!rows.length ? <p className="rounded-lg bg-surface px-3 py-2.5 text-xs text-muted">{empty}</p> : (
        <ul className="divide-y divide-line rounded-lg border border-line">
          {rows.map((r) => {
            const body = <><span>{r.name}<span className="block text-xs text-muted">{formatDate(r.date)}</span></span><span className="flex items-center gap-2">{r.right}</span></>;
            return <li key={r.id}>{r.href ? <Link href={r.href} className="flex items-center justify-between gap-3 px-3 py-2.5 hover:bg-surface/70">{body}</Link> : <div className="flex items-center justify-between gap-3 px-3 py-2.5">{body}</div>}</li>;
          })}
        </ul>
      )}
    </section>
  );
}
