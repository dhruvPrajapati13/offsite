"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { FileText, Pencil, Plus, Printer } from "lucide-react";
import { toast } from "sonner";
import { amountInWords, INVOICE_KIND_LABELS, PROFORMA_STATUS_LABELS, PROFORMA_STATUSES, type ProformaRow, type ProformaStatus } from "@offsite/shared";
import { api } from "@/lib/api";
import { useCompanyId, usePermission } from "@/lib/company";
import { formatDate, formatINR } from "@/lib/format";
import { useIsPhone } from "@/lib/use-is-phone";
import { cn } from "@/lib/utils";
import { useOpenParam } from "@/lib/use-open-param";
import { PrintSheet, SheetParty } from "@/components/common/print-sheet";
import { Button } from "@/components/ui/button";
import { FilterBar } from "@/components/ui/filter-bar";
import { Field, Input, Select } from "@/components/ui/form";
import { Badge, Card, EmptyState, ErrorState, RowMenu, Spinner } from "@/components/ui/misc";
import { ConfirmDialog, Dialog, Drawer } from "@/components/ui/overlay";
import { HistoryPanel } from "@/features/audit/history";
import { useProjectOptions } from "@/features/finance/api";
import { proformasBase, useInvalidateBoq, useProforma, useProformas, type ProformaDetail } from "./api";
import { BillTotals } from "./bill-form";
import { fmtQty, today } from "./bits";
import { ProformaFormDrawer } from "./proforma-form";

export const PROFORMA_TONE: Record<ProformaStatus, "blue" | "green" | "neutral"> = { open: "blue", converted: "green", cancelled: "neutral" };
/** Where a proforma came from. */
export const proformaSource = (p: Pick<ProformaRow, "kind" | "boq">) => (p.kind === "custom" ? "Typed" : `${INVOICE_KIND_LABELS[p.kind]}${p.boq ? ` · ${p.boq.number}` : ""}`);

/** Proforma invoices of one project (on its Transactions page), or of every project in company Finance. */
export function ProformasView({ projectId }: { projectId?: string }) {
  const canCreate = usePermission("finance", "create");
  const [filters, setFilters] = useState({ status: "", projectId: "" });
  const [openId, setOpenId] = useOpenParam();
  const [form, setForm] = useState<{ proforma?: ProformaDetail; projectId: string } | null>(null);
  const projects = useProjectOptions(!projectId);
  const q = useProformas(filters, projectId);
  const rows = q.data ?? [];
  const filtered = !!(filters.status || filters.projectId);
  const waiting = rows.filter((p) => p.status === "open");
  const row = rows.find((p) => p.id === openId);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3 phone:gap-2 phone:*:grow">
        <FilterBar count={Object.values(filters).filter(Boolean).length} onClear={() => setFilters({ status: "", projectId: "" })}>
          <label className="text-xs text-muted">
            <span className="mb-1 block">Status</span>
            <Select className="w-44" value={filters.status} onChange={(e) => setFilters((f) => ({ ...f, status: e.target.value }))}>
              <option value="">Any status</option>
              {PROFORMA_STATUSES.map((s) => <option key={s} value={s}>{PROFORMA_STATUS_LABELS[s]}</option>)}
            </Select>
          </label>
          {!projectId && (
            <label className="text-xs text-muted">
              <span className="mb-1 block">Project</span>
              <Select className="w-52" value={filters.projectId} onChange={(e) => setFilters((f) => ({ ...f, projectId: e.target.value }))}>
                <option value="">All projects</option>
                {projects.data?.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </Select>
            </label>
          )}
        </FilterBar>
        {canCreate && projectId && <Button onClick={() => setForm({ projectId })}><Plus className="h-4 w-4" /> Proforma invoice</Button>}
      </div>
      <p className="text-xs text-muted">
        Not in any balance or GST figure until converted into an invoice.
        {waiting.length > 0 && <> {waiting.length} not converted, <span className="num text-text">{formatINR(waiting.reduce((s, p) => s + p.total, 0))}</span>.</>}
      </p>

      <Card>
        {q.isLoading ? (
          <Spinner label="Loading proforma invoices" />
        ) : q.error ? (
          <ErrorState error={q.error} onRetry={() => q.refetch()} />
        ) : !rows.length ? (
          <EmptyState icon={<FileText className="h-5 w-5" />} title={filtered ? "No proforma invoices match" : "No proforma invoices yet"}>
            {filtered ? "Try different filters." : projectId ? "Show the client what will be billed before you raise the invoice." : "Raise one from a project’s Transactions page or its BOQ."}
          </EmptyState>
        ) : (
          <div className="overflow-x-auto">
            <table className="card-table w-full text-sm">
              <thead>
                <tr className="border-b border-line text-left text-xs text-muted">
                  <th className="px-4 py-2.5 font-medium">Number</th>
                  <th className="px-4 py-2.5 font-medium">Client</th>
                  {!projectId && <th className="px-4 py-2.5 font-medium max-lg:hidden">Project</th>}
                  <th className="hidden px-4 py-2.5 font-medium md:table-cell">Made from</th>
                  <th className="px-4 py-2.5 font-medium">Status</th>
                  <th className="px-4 py-2.5 text-right font-medium">Total</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((p) => (
                  <tr key={p.id} tabIndex={0} onClick={() => setOpenId(p.id)} onKeyDown={(e) => e.key === "Enter" && setOpenId(p.id)} className={cn("cursor-pointer border-b border-line last:border-0 hover:bg-surface/70 focus:bg-surface/70 focus:outline-none", p.status === "cancelled" && "opacity-60")}>
                    <td data-cell="meta" className="whitespace-nowrap px-4 py-2.5 font-medium">{p.number}<span className="block text-xs font-normal text-muted">{formatDate(p.date)}</span></td>
                    <td data-cell="title" className="max-w-56 truncate px-4 py-2.5 phone:font-medium">{p.client?.name ?? "—"}</td>
                    {!projectId && <td data-cell="meta" className="max-w-48 truncate px-4 py-2.5 md:max-lg:hidden">{p.project.name}</td>}
                    <td className="hidden px-4 py-2.5 text-muted md:table-cell">{proformaSource(p)}</td>
                    <td data-cell="status" className="px-4 py-2.5"><Badge tone={PROFORMA_TONE[p.status]}>{PROFORMA_STATUS_LABELS[p.status]}</Badge>{p.invoiceNumber && <span className="mt-0.5 block text-xs text-muted">{p.invoiceNumber}</span>}</td>
                    <td data-cell="amount" className="num whitespace-nowrap px-4 py-2.5 text-right font-medium">{formatINR(p.total, true)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {openId && (row || projectId) && <ProformaDrawer key={openId} id={openId} row={row} projectId={row?.project.id ?? projectId!} onClose={() => setOpenId(null)} onEdit={(proforma) => { setOpenId(null); setForm({ proforma, projectId: row?.project.id ?? projectId! }); }} />}
      {form && <ProformaFormDrawer projectId={form.projectId} proforma={form.proforma} onClose={() => setForm(null)} onSaved={setOpenId} />}
    </div>
  );
}

function ProformaDrawer({ id, row, projectId, onClose, onEdit }: { id: string; row?: ProformaRow; projectId: string; onClose: () => void; onEdit: (p: ProformaDetail) => void }) {
  const companyId = useCompanyId();
  const router = useRouter();
  const invalidate = useInvalidateBoq();
  const canEnter = usePermission("finance", "create");
  const canBoq = usePermission("boq", "view");
  const q = useProforma(projectId, id);
  const [dialog, setDialog] = useState<null | "convert" | "cancel" | "delete">(null);
  const [date, setDate] = useState(today());
  const [busy, setBusy] = useState(false);
  const p = q.data;
  const open = p?.status === "open";
  const project = `/c/${companyId}/p/${projectId}`;
  const boqBill = p?.boqId && canBoq ? `${project}/boq/${p.boqId}/bill/${p.id}?proforma=1` : null;
  const invoice = p?.invoiceId ? `${project}/transaction?open=${p.invoiceId}` : null;

  async function run(path: string, method: "POST" | "DELETE", done: string, body?: unknown) {
    setBusy(true);
    try {
      const result = await api<{ invoiceId?: string } | undefined>(`${proformasBase(companyId, projectId)}/${id}${path}`, { method, body });
      await invalidate();
      toast.success(done);
      setDialog(null);
      return { ...result };
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Drawer
        open
        onClose={onClose}
        title={p?.number ?? "Proforma invoice"}
        description={p ? `${p.client.name} · ${formatDate(p.date)}` : undefined}
        width="max-w-2xl"
        footer={p && (
          <>
            <Button variant="secondary" onClick={() => window.print()}><Printer className="h-4 w-4" /> Print</Button>
            {open && canEnter && !p.boqId && <Button variant="secondary" onClick={() => onEdit(p)}><Pencil className="h-4 w-4" /> Edit</Button>}
            {open && canEnter && (!p.boqId || canBoq) && <Button onClick={() => setDialog("convert")}>Convert to invoice</Button>}
            {canEnter && p.status !== "converted" && <RowMenu label="More actions" items={[{ label: "Cancel proforma", hidden: !open, onClick: () => setDialog("cancel") }, { label: "Delete", danger: true, onClick: () => setDialog("delete") }]} />}
          </>
        )}
      >
        {q.isLoading ? (
          <Spinner label="Loading proforma" />
        ) : q.error || !p ? (
          <ErrorState error={q.error} onRetry={() => q.refetch()} />
        ) : (
          <div className="space-y-6 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <Badge tone={PROFORMA_TONE[p.status]}>{PROFORMA_STATUS_LABELS[p.status]}</Badge>
              <p className="num text-2xl font-semibold">{formatINR(p.totals.total, true)}</p>
            </div>
            {invoice && <p className="rounded-lg bg-surface px-3 py-2 text-xs text-muted">Became invoice <Link href={invoice} className="font-medium text-brand-700 hover:underline">{p.invoiceNumber ?? "Open it"}</Link>. Deleting that invoice opens this proforma again.</p>}
            {p.boqId && <p className="rounded-lg bg-surface px-3 py-2 text-xs text-muted">Made from {row?.boq ? `BOQ ${row.boq.number}` : "a BOQ"}{boqBill ? <>. <Link href={boqBill} className="font-medium text-brand-700 hover:underline">Open it there</Link> to edit or print it.</> : "."}</p>}
            <Lines p={p} />
            {p.notes && <div><h3 className="text-xs font-medium text-muted">Notes</h3><p className="mt-1 whitespace-pre-wrap">{p.notes}</p></div>}
            <HistoryPanel recordId={p.id} />
          </div>
        )}
      </Drawer>
      {p && (
        <PrintSheet printOnly title="Proforma invoice" number={p.number} meta={formatDate(p.date)}>
          <section className="grid gap-4 py-5 sm:grid-cols-2">
            <SheetParty label="Bill to" name={p.client.name} address={p.client.address} gstin={p.client.gstin} />
            <SheetParty right label="Project" name={row?.project.name} />
          </section>
          <Lines p={p} />
          <p className="mt-5 text-xs text-muted"><span className="block">Total in words</span><span className="text-sm text-text">{amountInWords(p.totals.total)}</span></p>
          {p.notes && <p className="mt-3 whitespace-pre-wrap text-xs text-muted">{p.notes}</p>}
          <p className="mt-6 text-xs text-muted">This is a proforma invoice, not a tax invoice.</p>
        </PrintSheet>
      )}
      {dialog === "convert" && (
        <Dialog open onClose={() => setDialog(null)} title="Convert to an invoice">
          <form
            className="space-y-4 text-text"
            onSubmit={(e) => {
              e.preventDefault();
              void run("/convert", "POST", "Invoice raised", { date }).then((r) => { if (r?.invoiceId) router.push(`${project}/transaction?open=${r.invoiceId}`); });
            }}
          >
            <p className="text-sm text-muted">The invoice counts in balances and GST, and gets the next invoice number. A proforma can be converted once.</p>
            <Field label="Invoice date" required>{(f) => <Input {...f} type="date" max={today()} value={date} onChange={(e) => setDate(e.target.value)} />}</Field>
            <div className="flex justify-end gap-2"><Button variant="secondary" onClick={() => setDialog(null)}>Cancel</Button><Button type="submit" loading={busy}>Raise invoice</Button></div>
          </form>
        </Dialog>
      )}
      <ConfirmDialog
        open={dialog === "cancel" || dialog === "delete"}
        onClose={() => setDialog(null)}
        danger
        loading={busy}
        title={dialog === "cancel" ? "Cancel this proforma?" : `Delete ${p?.number ?? "this proforma"}?`}
        message={dialog === "cancel" ? "It stays listed as cancelled, and can’t be converted." : "It is removed from the list. No balance changes."}
        confirmLabel={dialog === "cancel" ? "Cancel proforma" : "Delete"}
        onConfirm={() => void (dialog === "cancel" ? run("/cancel", "POST", "Proforma cancelled") : run("", "DELETE", "Proforma deleted").then((r) => r && onClose()))}
      />
    </>
  );
}

function Lines({ p }: { p: ProformaDetail }) {
  const phone = useIsPhone();
  return (
    <div className="space-y-4">
      <div className="overflow-x-auto">
        <table className="card-table card-table-flush w-full text-sm">
          <thead>
            <tr className="border-b border-line text-left text-xs text-muted">
              <th className="py-2 pr-2 font-medium">Item</th>
              <th className="px-2 py-2 text-right font-medium">Qty</th>
              <th className="px-2 py-2 text-right font-medium">Rate</th>
              <th className="px-2 py-2 text-right font-medium">GST</th>
              <th className="py-2 pl-2 text-right font-medium">Amount</th>
            </tr>
          </thead>
          <tbody>
            {p.lines.map((l, i) => (
              <tr key={i} className="border-b border-line align-top last:border-0">
                <td data-cell="title" className="py-2 pr-2">{l.description}</td>
                <td data-cell="meta" className="num whitespace-nowrap px-2 py-2 text-right">{fmtQty(l.quantity)} {l.unit}{phone && ` × ${formatINR(l.rate, true)}`}</td>
                <td className="num px-2 py-2 text-right">{formatINR(l.rate, true)}</td>
                <td data-cell={l.gstRate ? "status" : undefined} data-before="GST" className="num px-2 py-2 text-right">{l.gstRate}%</td>
                <td data-cell="amount" className="num py-2 pl-2 text-right">{formatINR(l.amount, true)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="ml-auto max-w-xs"><BillTotals totals={p.totals} deductionNote={p.deductionNote} retentionPct={p.retentionPct} /></div>
    </div>
  );
}
