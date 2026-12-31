"use client";

import { Suspense, useState } from "react";
import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft, Pencil, Plus, Printer } from "lucide-react";
import { toast } from "sonner";
import { amountInWords, INVOICE_KIND_LABELS } from "@offsite/shared";
import { api } from "@/lib/api";
import { useCompanyId, usePermission, useSiteStaff } from "@/lib/company";
import { formatDate, formatINR } from "@/lib/format";
import { usePreload } from "@/lib/load-part";
import { RequirePermission } from "@/components/common/guard";
import { PrintSheet, SheetParty } from "@/components/common/print-sheet";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/form";
import { Badge, ErrorState, RowMenu, Spinner } from "@/components/ui/misc";
import { ConfirmDialog, Dialog } from "@/components/ui/overlay";
import { ApprovalBadge, ApprovalPanel } from "@/features/approvals/components";
import { HistoryPanel } from "@/features/audit/history";
import { useProject } from "@/features/projects/api";
import { AttachmentList } from "@/features/site/attachments";
import { loadMoneyForms, TransactionFormDrawer } from "@/features/transactions/lazy";
import { boqBase, useBill, useBoq, useInvalidateBoq } from "@/features/boq/api";
import { BillFormDrawer, BillTotals } from "@/features/boq/bill-form";
import { fmtQty, today } from "@/features/boq/bits";

export default function BillPage() {
  return (
    <RequirePermission module="boq">
      <Suspense fallback={<Spinner />}>
        <BillView />
      </Suspense>
    </RequirePermission>
  );
}

function BillView() {
  const { projectId, boqId, billId } = useParams<{ projectId: string; boqId: string; billId: string }>();
  const proforma = useSearchParams().get("proforma") === "1";
  const companyId = useCompanyId();
  const router = useRouter();
  const query = useBill(projectId, boqId, billId, proforma);
  const boq = useBoq(projectId, boqId);
  const project = useProject(projectId);
  const invalidate = useInvalidateBoq();
  const canBill = usePermission("finance", "create");
  const site = useSiteStaff();
  const canReceive = canBill && !site;
  const canEdit = usePermission("finance", "edit");
  const canDelete = usePermission("finance", "delete");
  const [open, setOpen] = useState<null | "edit" | "receive" | "convert" | "release" | "delete" | "cancel">(null);
  const [date, setDate] = useState(today());
  const [busy, setBusy] = useState(false);
  usePreload(loadMoneyForms);

  if (query.isLoading || boq.isLoading) return <Spinner label="Loading bill" />;
  if (query.error || !query.data || !boq.data) return <ErrorState error={query.error ?? boq.error} onRetry={() => query.refetch()} />;
  const b = query.data;
  const back = `/c/${companyId}/p/${projectId}/boq/${boqId}`;
  const url = `${boqBase(companyId, projectId)}/${boqId}`;
  const held = b.retention > 0 && !b.retentionReleasedAt;

  async function run(work: () => Promise<unknown>, done: string, after?: () => void) {
    setBusy(true);
    try {
      const result = await work();
      await invalidate();
      toast.success(done);
      setOpen(null);
      after?.();
      return result;
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto max-w-5xl space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link href={back} className="inline-flex items-center gap-1 text-xs text-muted hover:text-text"><ArrowLeft className="h-3.5 w-3.5" /> Back to {boq.data.number}</Link>
        <div className="flex flex-wrap items-center gap-2 phone:w-full phone:[&>button]:grow">
          {!proforma && b.approvalStatus === "approved" && b.dueNow > 0 && canReceive && <Button onClick={() => setOpen("receive")}><Plus className="h-4 w-4" /> Payment in</Button>}
          {proforma && b.status === "open" && canBill && <Button onClick={() => setOpen("convert")}>Convert to invoice</Button>}
          {proforma && b.invoiceId && <Link href={`${back}/bill/${b.invoiceId}`} className="text-sm font-medium text-brand-700 hover:underline">Open the invoice</Link>}
          {(proforma ? b.status === "open" && canBill : canEdit && !b.retentionReleasedAt) && <Button variant="secondary" onClick={() => setOpen("edit")}><Pencil className="h-4 w-4" /> Edit</Button>}
          <Button variant="secondary" onClick={() => window.print()}><Printer className="h-4 w-4" /> Print or save as PDF</Button>
          <RowMenu
            items={[
              { label: "Release retention", hidden: proforma || !canEdit || !held || b.approvalStatus !== "approved", onClick: () => setOpen("release") },
              { label: "Hold retention again", hidden: proforma || !canEdit || !b.retentionReleasedAt, onClick: () => void run(() => api(`${url}/invoices/${b.id}/retention`, { method: "DELETE" }), "Retention held again") },
              { label: "Cancel proforma", danger: true, hidden: !proforma || b.status !== "open" || !canBill, onClick: () => setOpen("cancel") },
              { label: "Delete invoice", danger: true, hidden: proforma || !canDelete, onClick: () => setOpen("delete") },
            ]}
          />
        </div>
      </div>

      {!proforma && (
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2 rounded-2xl border border-line bg-white px-5 py-3.5 text-sm shadow-xs">
          <span className="flex items-center gap-2"><Badge>{INVOICE_KIND_LABELS[b.kind]}</Badge><ApprovalBadge status={b.approvalStatus} />{b.approvalStatus === "approved" && <Badge tone={b.dueNow > 0 ? "amber" : "green"}>{b.dueNow > 0 ? "Payment due" : "Received"}</Badge>}</span>
          <span className="text-muted">Received <strong className="num text-text">{formatINR(b.received, true)}</strong></span>
          <span className="text-muted">Due now <strong className="num text-text">{formatINR(b.dueNow, true)}</strong></span>
          {b.retention > 0 && <span className="text-muted">Retention <strong className="num text-text">{formatINR(b.retention, true)}</strong> {b.retentionReleasedAt ? `released ${formatDate(b.retentionReleasedAt)}` : "held"}</span>}
        </div>
      )}
      {proforma && b.status === "cancelled" && <p className="rounded-lg bg-surface px-3 py-2 text-sm text-muted">This proforma was cancelled.</p>}

      <PrintSheet title={proforma ? "Proforma invoice" : "Tax invoice"} number={b.number} meta={`${formatDate(b.date)} · ${INVOICE_KIND_LABELS[b.kind]}`} signature={!proforma}>
        <section className="grid gap-4 py-5 sm:grid-cols-2">
          <SheetParty label="Bill to" name={b.client.name} address={b.client.address} gstin={b.client.gstin} />
          <SheetParty right label="Project" name={project.data?.name} address={`${boq.data.number} · ${boq.data.title}`} />
        </section>
        <div className="overflow-x-auto">
          <table className={`w-full ${b.kind === "ra" ? "min-w-[720px]" : ""} print:min-w-0`}>
            <thead>
              <tr className="border-y border-line-strong text-left text-xs text-muted">
                <th className="py-2 pr-2 font-medium">#</th>
                <th className="px-2 py-2 font-medium">Description</th>
                <th className="px-2 py-2 font-medium">HSN</th>
                {b.kind === "ra" && <><th className="px-2 py-2 text-right font-medium">BOQ</th><th className="px-2 py-2 text-right font-medium">Previous</th></>}
                <th className="px-2 py-2 text-right font-medium">{b.kind === "ra" ? "This bill" : "Qty"}</th>
                {b.kind === "ra" && <th className="px-2 py-2 text-right font-medium">Cumulative</th>}
                <th className="px-2 py-2 text-right font-medium">Rate</th>
                <th className="px-2 py-2 text-right font-medium">GST</th>
                <th className="py-2 pl-2 text-right font-medium">Amount</th>
              </tr>
            </thead>
            <tbody>
              {b.lines.map((l, i) => (
                <tr key={i} className="border-b border-line align-top">
                  <td className="num py-2 pr-2 text-muted">{i + 1}</td>
                  <td className="px-2 py-2">{l.code ? `${l.code} · ` : ""}{l.description}</td>
                  <td className="px-2 py-2 text-muted">{l.hsn ?? "—"}</td>
                  {b.kind === "ra" && <><td className="num px-2 py-2 text-right">{l.boqQty === null ? "—" : fmtQty(l.boqQty)}</td><td className="num px-2 py-2 text-right">{l.previousQty === null ? "—" : fmtQty(l.previousQty)}</td></>}
                  <td className="num whitespace-nowrap px-2 py-2 text-right font-medium">{fmtQty(l.quantity)} {l.unit}</td>
                  {b.kind === "ra" && <td className="num px-2 py-2 text-right">{l.cumulativeQty === null ? "—" : fmtQty(l.cumulativeQty)}</td>}
                  <td className="num px-2 py-2 text-right">{formatINR(l.rate, true)}{l.discount > 0 && <span className="block text-xs text-muted">−{l.discount}%</span>}</td>
                  <td className="num px-2 py-2 text-right">{l.gstRate}%</td>
                  <td className="num py-2 pl-2 text-right">{formatINR(l.amount, true)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="mt-5 grid gap-6 sm:grid-cols-2">
          <div className="space-y-4 text-xs text-muted">
            <p><span className="block">Total in words</span><span className="text-sm text-text">{amountInWords(b.totals.total)}</span></p>
            {b.notes && <p className="whitespace-pre-wrap">{b.notes}</p>}
            {boq.data.terms && <div><p className="font-medium text-text">Terms</p><p className="whitespace-pre-wrap">{boq.data.terms}</p></div>}
          </div>
          <BillTotals totals={b.totals} deductionNote={b.deductionNote} retentionPct={b.retentionPct} />
        </div>
        {proforma && <p className="mt-6 text-xs text-muted">This is a proforma invoice, not a tax invoice.</p>}
      </PrintSheet>

      {!proforma && (
        <div className="space-y-5 text-sm">
          <ApprovalPanel docType="transaction" docId={b.id} alsoInvalidate={[["boq", companyId], ["transactions", companyId], ["finance", companyId], ["parties", companyId], ["projects", companyId]]} />
          {!!b.attachments?.length && <div><h3 className="mb-2 text-xs font-medium text-muted">Attachments</h3><AttachmentList files={b.attachments} /></div>}
          <HistoryPanel recordId={b.id} />
        </div>
      )}

      {open === "edit" && <BillFormDrawer projectId={projectId} boq={boq.data} kind={b.kind} proforma={proforma} bill={b} files={b.attachments} onClose={() => setOpen(null)} />}
      {open === "receive" && <TransactionFormDrawer scope={{ projectId }} type="payment_in" prefill={{ partyId: b.clientId, projectId, amount: b.dueNow, billIds: [b.id], notes: `Received against ${b.number}` }} onClose={() => setOpen(null)} onSaved={() => void invalidate()} />}
      {(open === "convert" || open === "release") && (
        <Dialog open onClose={() => setOpen(null)} title={open === "convert" ? "Convert to an invoice" : "Release the retention"}>
          <form
            className="space-y-4 text-text"
            onSubmit={(e) => {
              e.preventDefault();
              if (open === "release") void run(() => api(`${url}/invoices/${b.id}/retention`, { method: "POST", body: { date } }), "Retention released");
              else void run(() => api<{ invoiceId: string }>(`${url}/proformas/${b.id}/convert`, { method: "POST", body: { date } }), "Invoice raised").then((r) => { if (r) router.push(`${back}/bill/${(r as { invoiceId: string }).invoiceId}`); });
            }}
          >
            <p className="text-sm text-muted">{open === "convert" ? "The invoice counts in balances and GST, and gets the next invoice number." : `${formatINR(b.retention, true)} becomes due from the client.`}</p>
            <Field label={open === "convert" ? "Invoice date" : "Released on"} required>{(p) => <Input {...p} type="date" value={date} onChange={(e) => setDate(e.target.value)} />}</Field>
            <div className="flex justify-end gap-2"><Button variant="secondary" onClick={() => setOpen(null)}>Cancel</Button><Button type="submit" loading={busy}>{open === "convert" ? "Raise invoice" : "Release"}</Button></div>
          </form>
        </Dialog>
      )}
      <ConfirmDialog
        open={open === "delete" || open === "cancel"}
        onClose={() => setOpen(null)}
        danger
        loading={busy}
        title={open === "cancel" ? "Cancel this proforma?" : `Delete ${b.number}?`}
        message={open === "cancel" ? "It stays listed as cancelled." : "Its quantities can be billed again. Payments received against it stay as the client’s advance."}
        confirmLabel={open === "cancel" ? "Cancel proforma" : "Delete invoice"}
        onConfirm={() => void (open === "cancel" ? run(() => api(`${url}/proformas/${b.id}/cancel`, { method: "POST" }), "Proforma cancelled") : run(() => api(`${url}/invoices/${b.id}`, { method: "DELETE" }), "Invoice deleted", () => router.push(back)))}
      />
    </div>
  );
}
