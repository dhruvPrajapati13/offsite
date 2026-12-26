"use client";

import { useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { ArrowLeft, Pencil, Plus, Printer, Ruler } from "lucide-react";
import { toast } from "sonner";
import { round3, type OrderStatus, type WorkOrderItemView } from "@offsite/shared";
import { api } from "@/lib/api";
import { useCompanyId, usePermission } from "@/lib/company";
import { formatDate, formatINR } from "@/lib/format";
import { usePreload } from "@/lib/load-part";
import { RequirePermission } from "@/components/common/guard";
import { PrintSheet, SheetParty } from "@/components/common/print-sheet";
import { Button } from "@/components/ui/button";
import { Field, Input, Textarea } from "@/components/ui/form";
import { Badge, Card, EmptyState, ErrorState, ProgressBar, RowMenu, segItem, segTrack, Spinner } from "@/components/ui/misc";
import { ConfirmDialog, Dialog } from "@/components/ui/overlay";
import { ApprovalBadge, ApprovalPanel } from "@/features/approvals/components";
import { HistoryPanel } from "@/features/audit/history";
import { Figure, fmtQty, today } from "@/features/boq/bits";
import { useApiErrors } from "@/features/materials/form-bits";
import { ordersBase, useInvalidateOrders, useWorkOrder, type WorkBill, type WorkOrder } from "@/features/orders/api";
import { ORDER_ACTIONS, OrderBadge } from "@/features/orders/bits";
import { WorkBillFormDrawer } from "@/features/orders/work-bill-form";
import { WorkOrderFormDrawer } from "@/features/orders/work-order-form";
import { useProject } from "@/features/projects/api";
import { AttachmentList } from "@/features/site/attachments";
import { loadMoneyForms, TransactionFormDrawer } from "@/features/transactions/lazy";

export default function WorkOrderPage() {
  return <RequirePermission module="subcontracts"><OrderView /></RequirePermission>;
}

type Open =
  | { kind: "edit" }
  | { kind: "status"; status: OrderStatus }
  | { kind: "measure"; item: WorkOrderItemView }
  | { kind: "bill"; bill?: WorkBill }
  | { kind: "pay" | "release" | "deleteBill"; bill: WorkBill }
  | { kind: "unmeasure"; id: string };

function OrderView() {
  const { projectId, orderId } = useParams<{ projectId: string; orderId: string }>();
  const companyId = useCompanyId();
  const query = useWorkOrder(projectId, orderId);
  const invalidate = useInvalidateOrders();
  const canEdit = usePermission("subcontracts", "edit");
  const mayCreate = usePermission("subcontracts", "create");
  const finCreate = usePermission("finance", "create");
  const finEdit = usePermission("finance", "edit");
  const finDelete = usePermission("finance", "delete");
  const [tab, setTab] = useState<"work" | "bills" | "details">("work");
  const [open, setOpen] = useState<Open | null>(null);
  const [busy, setBusy] = useState(false);
  usePreload(loadMoneyForms);
  const [date, setDate] = useState(today());

  if (query.isLoading) return <Spinner label="Loading work order" />;
  if (query.error || !query.data) return <ErrorState error={query.error} onRetry={() => query.refetch()} />;
  const o = query.data;
  const url = `${ordersBase(companyId, projectId, "work-orders")}/${o.id}`;
  const live = o.status === "open" && o.approvalStatus === "approved";
  const money = o.value !== null;
  const started = o.items.some((i) => i.doneQty || i.billedQty) || o.issues.length > 0;
  const due = o.bills.filter((b) => b.approvalStatus === "approved").reduce((s, b) => s + b.dueNow, 0);
  const itemName = (id: string) => o.items.find((i) => i.id === id);

  async function run(work: () => Promise<unknown>, done: string) {
    setBusy(true);
    try {
      await work();
      await invalidate();
      toast.success(done);
      setOpen(null);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      <div className="space-y-5 print:hidden">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <Link href={`/c/${companyId}/p/${projectId}/subcontracts`} className="inline-flex items-center gap-1 text-xs text-muted hover:text-text"><ArrowLeft className="h-3.5 w-3.5" /> All work orders</Link>
            <h2 className="mt-1.5 flex flex-wrap items-center gap-2 text-lg font-semibold">{o.title} <OrderBadge order={o} /></h2>
            <p className="text-xs text-muted">{o.party.name} · {o.number} · {formatDate(o.date)}{o.startDate || o.endDate ? ` · ${o.startDate ? formatDate(o.startDate) : "…"} to ${o.endDate ? formatDate(o.endDate) : "…"}` : ""}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {live && mayCreate && finCreate && money && <Button onClick={() => setOpen({ kind: "bill" })}><Plus className="h-4 w-4" /> Record bill</Button>}
            {o.status === "open" && canEdit && <Button variant="secondary" onClick={() => setOpen({ kind: "edit" })}><Pencil className="h-4 w-4" /> Edit</Button>}
            <Button variant="secondary" onClick={() => window.print()}><Printer className="h-4 w-4" /> Print</Button>
            <RowMenu
              items={[
                { label: "Close order", hidden: !canEdit || !live, onClick: () => setOpen({ kind: "status", status: "closed" }) },
                { label: "Reopen order", hidden: !canEdit || o.status !== "closed", onClick: () => setOpen({ kind: "status", status: "open" }) },
                { label: "Cancel order", danger: true, hidden: !canEdit || o.status !== "open" || started, onClick: () => setOpen({ kind: "status", status: "cancelled" }) },
              ]}
            />
          </div>
        </div>

        {money && (
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Figure label="Order value" value={formatINR(o.value)} hint="Before GST" />
            <Figure label="Work measured" value={formatINR(o.workDone)} hint={`${o.progress.toFixed(1)}% of the value`} />
            <Figure label="Billed" value={formatINR(o.billed)} hint="Before GST" />
            <Figure label="Due to them" value={formatINR(due)} hint="Approved bills, with GST" />
          </div>
        )}
        <ApprovalPanel docType="work_order" docId={o.id} />

        <div className={segTrack} role="tablist" aria-label="Work order">
          {([["work", "Work", true], ["bills", `Bills (${o.bills.length})`, money], ["details", "Material and details", true]] as const).filter((t) => t[2]).map(([k, label]) => (
            <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={segItem(tab === k)}>{label}</button>
          ))}
        </div>

        {tab === "work" && (
          <>
            <Card className="overflow-x-auto">
              <table className="w-full text-sm sm:min-w-[720px]">
                <thead>
                  <tr className="border-b border-line text-left text-xs text-muted">
                    <th className="px-4 py-2.5 font-medium">Item</th>
                    <th className="px-3 py-2.5 text-right font-medium">Order</th>
                    <th className="hidden px-3 py-2.5 text-right font-medium sm:table-cell">Measured</th>
                    <th className="hidden px-3 py-2.5 font-medium sm:table-cell">Progress</th>
                    {money && <><th className="hidden px-3 py-2.5 text-right font-medium sm:table-cell">Billed</th><th className="hidden px-3 py-2.5 text-right font-medium sm:table-cell">Rate</th><th className="px-4 py-2.5 text-right font-medium">Amount</th></>}
                    {live && o.canMeasure && <th className="hidden w-28 sm:table-cell" />}
                  </tr>
                </thead>
                <tbody>
                  {o.items.map((i) => (
                    <tr key={i.id} className="border-b border-line last:border-0">
                      <td className="px-4 py-3">
                        {i.description}
                        {/* On a phone, what is done and the button sit under the item, not off to the side. */}
                        <div className="mt-1.5 space-y-2 sm:hidden">
                          <p className="text-xs text-muted">{fmtQty(i.doneQty)} {i.unit} measured</p>
                          <ProgressBar value={i.quantity ? (i.doneQty / i.quantity) * 100 : 0} />
                          {live && o.canMeasure && <Button size="sm" variant="secondary" aria-label={`Measure ${i.description}`} onClick={() => setOpen({ kind: "measure", item: i })}><Ruler className="h-3.5 w-3.5" /> Measure</Button>}
                        </div>
                      </td>
                      <td className="num whitespace-nowrap px-3 py-3 text-right">{fmtQty(i.quantity)} {i.unit}</td>
                      <td className={`num hidden px-3 py-3 text-right font-medium sm:table-cell ${i.doneQty > i.quantity ? "text-amber-700" : ""}`}>{fmtQty(i.doneQty)}</td>
                      <td className="hidden px-3 py-3 sm:table-cell"><ProgressBar value={i.quantity ? (i.doneQty / i.quantity) * 100 : 0} /></td>
                      {money && <><td className="num hidden px-3 py-3 text-right sm:table-cell">{fmtQty(i.billedQty)}</td><td className="num hidden px-3 py-3 text-right sm:table-cell">{formatINR(i.rate, true)}</td><td className="num px-4 py-3 text-right">{formatINR(i.amount, true)}</td></>}
                      {live && o.canMeasure && <td className="hidden px-3 py-3 text-right sm:table-cell"><Button size="sm" variant="secondary" aria-label={`Measure ${i.description}`} onClick={() => setOpen({ kind: "measure", item: i })}><Ruler className="h-3.5 w-3.5" /> Measure</Button></td>}
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
            <section>
              <h3 className="mb-2 text-sm font-semibold">Measurements</h3>
              {!o.measurements.length ? <p className="rounded-lg bg-surface px-4 py-3 text-sm text-muted">{live ? "Nothing measured yet. Record the quantity finished on each item." : "Work can be measured once the order is approved."}</p> : (
                <ul className="divide-y divide-line rounded-xl border border-line bg-white text-sm">
                  {o.measurements.map((m) => (
                    <li key={m.id} className="flex items-center gap-3 px-4 py-2.5">
                      <span className="min-w-0 flex-1">{itemName(m.itemId)?.description}<span className="block text-xs text-muted">{formatDate(m.date)}{m.by ? ` · ${m.by}` : ""}{m.note ? ` · ${m.note}` : ""}</span></span>
                      <span className="num font-medium">{m.quantity > 0 ? "+" : ""}{fmtQty(m.quantity)} {itemName(m.itemId)?.unit}</span>
                      {o.canMeasure && o.status === "open" && <button type="button" className="text-xs text-muted hover:text-red-700" onClick={() => setOpen({ kind: "unmeasure", id: m.id })}>Remove</button>}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </>
        )}

        {tab === "bills" && money && (!o.bills.length ? (
          <Card><EmptyState title="No bills yet">Record the subcontractor’s bill for the work measured. It becomes a purchase bill in the project’s transactions.</EmptyState></Card>
        ) : (
          <ul className="space-y-3">
            {o.bills.map((b) => {
              const approved = b.approvalStatus === "approved";
              return (
                <li key={b.id} className="space-y-3 rounded-2xl border border-line bg-white p-4 text-sm shadow-xs">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <p className="flex flex-wrap items-center gap-2 font-medium">{b.reference ? `Bill ${b.reference}` : "Bill"} <ApprovalBadge status={b.approvalStatus} />{approved && <Badge tone={b.dueNow > 0 ? "amber" : "green"}>{b.dueNow > 0 ? "Payment due" : "Paid"}</Badge>}</p>
                      <p className="text-xs text-muted">{formatDate(b.date)} · {b.lines.map((l) => `${fmtQty(l.quantity)} ${itemName(l.itemId)?.unit ?? ""} ${itemName(l.itemId)?.description ?? ""}`).join(", ")}</p>
                    </div>
                    <div className="flex items-center gap-2">
                      {approved && b.dueNow > 0 && finCreate && <Button size="sm" onClick={() => setOpen({ kind: "pay", bill: b })}><Plus className="h-3.5 w-3.5" /> Payment out</Button>}
                      <RowMenu
                        label={`Actions for bill ${b.reference ?? formatDate(b.date)}`}
                        items={[
                          { label: "Edit bill", hidden: !canEdit || !finEdit || !!b.retentionReleasedAt || o.status !== "open", onClick: () => setOpen({ kind: "bill", bill: b }) },
                          { label: "Release retention", hidden: !canEdit || !finEdit || !approved || !(b.retention > 0) || !!b.retentionReleasedAt, onClick: () => setOpen({ kind: "release", bill: b }) },
                          { label: "Hold retention again", hidden: !canEdit || !finEdit || !b.retentionReleasedAt, onClick: () => void run(() => api(`${url}/bills/${b.id}/retention`, { method: "DELETE" }), "Retention held again") },
                          { label: "Delete bill", danger: true, hidden: !canEdit || !finDelete, onClick: () => setOpen({ kind: "deleteBill", bill: b }) },
                        ]}
                      />
                    </div>
                  </div>
                  <dl className="grid grid-cols-2 gap-x-6 gap-y-1 text-xs text-muted sm:grid-cols-4">
                    <Amount label="Total" value={b.total} />
                    <Amount label={b.retentionReleasedAt ? `Retention released ${formatDate(b.retentionReleasedAt)}` : "Retention held"} value={b.retention} />
                    <Amount label="Paid" value={b.settled} />
                    <Amount label="Due now" value={b.dueNow} />
                  </dl>
                  <ApprovalPanel docType="transaction" docId={b.id} />
                  {b.attachments.length > 0 && <AttachmentList files={b.attachments} size="sm" />}
                </li>
              );
            })}
          </ul>
        ))}

        {tab === "details" && <Details order={o} />}
      </div>

      <PrintSheet printOnly title="Work order" number={o.number} meta={formatDate(o.date)} signature={o.approvalStatus === "approved"}>
        <PrintedOrder order={o} projectId={projectId} />
      </PrintSheet>

      {open?.kind === "edit" && <WorkOrderFormDrawer projectId={projectId} order={o} onClose={() => setOpen(null)} />}
      {open?.kind === "bill" && <WorkBillFormDrawer projectId={projectId} order={o} bill={open.bill} onClose={() => setOpen(null)} />}
      {open?.kind === "measure" && <MeasureDialog url={url} item={open.item} onClose={() => setOpen(null)} />}
      {open?.kind === "pay" && <TransactionFormDrawer scope={{ projectId }} type="payment_out" prefill={{ partyId: o.party.id, projectId, amount: open.bill.dueNow, billIds: [open.bill.id], notes: `Paid against ${o.number}${open.bill.reference ? `, bill ${open.bill.reference}` : ""}` }} onClose={() => setOpen(null)} onSaved={() => void invalidate()} />}
      {open?.kind === "release" && (
        <Dialog open onClose={() => setOpen(null)} title="Release the retention" footer={<><Button variant="secondary" onClick={() => setOpen(null)}>Cancel</Button><Button loading={busy} onClick={() => void run(() => api(`${url}/bills/${open.bill.id}/retention`, { method: "POST", body: { date } }), "Retention released")}>Release</Button></>}>
          <div className="space-y-4 text-text">
            <p className="text-sm text-muted">{formatINR(open.bill.retention, true)} becomes due to the subcontractor.</p>
            <Field label="Released on" required>{(p) => <Input {...p} type="date" value={date} onChange={(e) => setDate(e.target.value)} />}</Field>
          </div>
        </Dialog>
      )}
      {open?.kind === "status" && <ConfirmDialog open onClose={() => setOpen(null)} danger={open.status === "cancelled"} loading={busy} title={ORDER_ACTIONS[open.status].title} message={ORDER_ACTIONS[open.status].message} confirmLabel={ORDER_ACTIONS[open.status].label} onConfirm={() => void run(() => api(`${url}/status`, { method: "POST", body: { status: open.status } }), ORDER_ACTIONS[open.status].done)} />}
      {open?.kind === "unmeasure" && <ConfirmDialog open onClose={() => setOpen(null)} danger loading={busy} title="Remove this measurement?" message="The quantity done on the item goes down." confirmLabel="Remove" onConfirm={() => void run(() => api(`${url}/measurements/${open.id}`, { method: "DELETE" }), "Measurement removed")} />}
      {open?.kind === "deleteBill" && <ConfirmDialog open onClose={() => setOpen(null)} danger loading={busy} title="Delete this bill?" message="Its quantities can be billed again. Payments made against it stay as an advance to the subcontractor." confirmLabel="Delete bill" onConfirm={() => void run(() => api(`${url}/bills/${open.bill.id}`, { method: "DELETE" }), "Bill deleted")} />}
    </div>
  );
}

const Amount = ({ label, value }: { label: string; value: number }) => <div><dt>{label}</dt><dd className="num text-sm font-medium text-text">{formatINR(value, true)}</dd></div>;

function MeasureDialog({ url, item, onClose }: { url: string; item: WorkOrderItemView; onClose: () => void }) {
  const invalidate = useInvalidateOrders();
  const err = useApiErrors();
  const [v, setV] = useState({ quantity: "", date: today(), note: "" });
  const [saving, setSaving] = useState(false);
  const after = round3(item.doneQty + (Number(v.quantity) || 0));
  async function save() {
    setSaving(true);
    try {
      await api(`${url}/measurements`, { method: "POST", body: { ...v, itemId: item.id } });
      await invalidate();
      toast.success("Work measured");
      onClose();
    } catch (e) {
      err.fail(e);
    } finally {
      setSaving(false);
    }
  }
  return (
    <Dialog open onClose={onClose} title={`Measure ${item.description}`} footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={save} loading={saving}>Save</Button></>}>
      <div className="space-y-4 text-text">
        <div className="grid grid-cols-2 gap-4">
          <Field label={`Done since last time (${item.unit})`} required error={err.get("quantity")}>{(p) => <Input {...p} autoFocus inputMode="decimal" value={v.quantity} onChange={(e) => setV({ ...v, quantity: e.target.value })} />}</Field>
          <Field label="Date" required error={err.get("date")}>{(p) => <Input {...p} type="date" value={v.date} onChange={(e) => setV({ ...v, date: e.target.value })} />}</Field>
        </div>
        <p className={`text-xs ${after > item.quantity ? "text-amber-700" : "text-muted"}`}>{fmtQty(after)} of {fmtQty(item.quantity)} {item.unit} done after this{after > item.quantity ? ", more than was ordered" : ""}. Use a minus sign to correct an earlier entry.</p>
        <Field label="Note" error={err.get("note")}>{(p) => <Textarea {...p} rows={2} value={v.note} onChange={(e) => setV({ ...v, note: e.target.value })} placeholder="Where, or who checked it" />}</Field>
      </div>
    </Dialog>
  );
}

function Details({ order: o }: { order: WorkOrder }) {
  return (
    <div className="space-y-5 text-sm">
      <section>
        <h3 className="mb-2 text-sm font-semibold">Material issued to them</h3>
        {!o.issues.length ? <p className="rounded-lg bg-surface px-4 py-3 text-muted">None. Pick this work order on a “Used” entry in the Material tab to record material given to the subcontractor.</p> : (
          <ul className="divide-y divide-line rounded-xl border border-line bg-white">
            {o.issues.map((i, k) => <li key={k} className="flex justify-between gap-3 px-4 py-2.5"><span>{i.material}<span className="block text-xs text-muted">{formatDate(i.date)}</span></span><span className="num font-medium">{fmtQty(i.quantity)} {i.unit}</span></li>)}
          </ul>
        )}
      </section>
      <dl className="grid grid-cols-2 gap-4 rounded-xl border border-line bg-white p-4 sm:grid-cols-3">
        <div><dt className="text-xs text-muted">Retention</dt><dd>{o.retentionPct}%</dd></div>
        <div><dt className="text-xs text-muted">Raised by</dt><dd>{o.createdByName ?? "—"}</dd></div>
        {o.terms && <div className="col-span-full"><dt className="text-xs text-muted">Terms</dt><dd className="whitespace-pre-wrap">{o.terms}</dd></div>}
        {o.notes && <div className="col-span-full"><dt className="text-xs text-muted">Notes</dt><dd className="whitespace-pre-wrap">{o.notes}</dd></div>}
      </dl>
      {o.attachments.length > 0 && <AttachmentList files={o.attachments} />}
      <HistoryPanel recordId={o.id} />
    </div>
  );
}

function PrintedOrder({ order: o, projectId }: { order: WorkOrder; projectId: string }) {
  const project = useProject(projectId).data;
  return (
    <>
      <section className="grid grid-cols-2 gap-4 py-5">
        <SheetParty label="To" name={o.party.name} />
        <SheetParty right label="Project" name={project?.name} address={o.title} />
      </section>
      <table className="w-full">
        <thead><tr className="border-y border-line-strong text-left text-xs text-muted"><th className="py-2 font-medium">Work</th><th className="px-2 py-2 text-right font-medium">Quantity</th>{o.value !== null && <><th className="px-2 py-2 text-right font-medium">Rate</th><th className="px-2 py-2 text-right font-medium">GST</th><th className="py-2 text-right font-medium">Amount</th></>}</tr></thead>
        <tbody>
          {o.items.map((i) => <tr key={i.id} className="border-b border-line"><td className="py-2">{i.description}</td><td className="num px-2 py-2 text-right">{fmtQty(i.quantity)} {i.unit}</td>{o.value !== null && <><td className="num px-2 py-2 text-right">{formatINR(i.rate, true)}</td><td className="num px-2 py-2 text-right">{i.gstRate}%</td><td className="num py-2 text-right">{formatINR(i.amount, true)}</td></>}</tr>)}
        </tbody>
      </table>
      {o.value !== null && <p className="mt-3 text-right font-semibold">Value before GST {formatINR(o.value, true)}</p>}
      <p className="mt-3 text-xs text-muted">{[o.startDate && `Start ${formatDate(o.startDate)}`, o.endDate && `Finish by ${formatDate(o.endDate)}`, o.retentionPct > 0 && `Retention ${o.retentionPct}%`].filter(Boolean).join(" · ")}</p>
      {o.terms && <div className="mt-4 text-xs"><p className="font-medium">Terms</p><p className="whitespace-pre-wrap text-muted">{o.terms}</p></div>}
    </>
  );
}
