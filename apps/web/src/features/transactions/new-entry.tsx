"use client";

import { useState } from "react";
import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { TRANSACTION_TYPE_LABELS, type BillType } from "@offsite/shared";
import { useCompanyId, useSiteStaff } from "@/lib/company";
import { formatDate, formatINR } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { EmptyState, ErrorState, Spinner } from "@/components/ui/misc";
import { Dialog } from "@/components/ui/overlay";
import { ProformaFormDrawer } from "@/features/boq/proforma-form";
import { usePettyCashOptions } from "@/features/finance/api";
import { ProjectPickerDialog } from "@/features/finance/project-picker";
import { MaterialBillDrawer } from "@/features/materials/bill-form";
import { PartySelect } from "@/features/materials/party-select";
import { MaterialReturnDrawer } from "@/features/materials/return-form";
import { MaterialSaleDrawer } from "@/features/materials/sale-form";
import { TransferFormDrawer } from "@/features/materials/transfer-form";
import { useWorkOrder, useWorkOrders } from "@/features/orders/api";
import { WorkBillFormDrawer } from "@/features/orders/work-bill-form";
import { useProject } from "@/features/projects/api";
import { useOpenBills, type OpenBill, type TxScope } from "./api";
import { FORM_TYPES, PROJECT_ONLY, type EntryKind } from "./entry-kinds";
import { MyMoneyDrawer } from "./my-money-form";
import { PartyPaymentDrawer } from "./party-payment-form";
import { TransactionFormDrawer } from "./transaction-form";
import { WriteOffDialog } from "./write-off";

/** The form behind each choice of "+ Transaction". Mount it with the kind that was picked. */
export function NewEntry({ kind, scope, onClose }: { kind: EntryKind; scope: TxScope; onClose: () => void }) {
  const [picked, setPicked] = useState<string | null | undefined>("projectId" in scope ? scope.projectId : undefined);
  const projectOnly = PROJECT_ONLY.includes(kind);
  const ownMoney = useSiteStaff() && (kind === "i_paid" || kind === "i_received");
  // The other forms ask for the project themselves.
  if (picked === undefined && (projectOnly || ownMoney || kind === "i_paid")) return <ProjectPickerDialog projectOnly={projectOnly} onPick={setPicked} onClose={onClose} />;

  if (ownMoney) return <MyMoneyDrawer scope={scope} projectId={picked ?? null} received={kind === "i_received"} onClose={onClose} />;
  const type = FORM_TYPES[kind];
  if (type) return <TransactionFormDrawer scope={scope} type={type} equipment={kind === "equipment_expense"} onClose={onClose} />;
  if (kind === "party_payment") return <PartyPaymentDrawer scope={scope} onClose={onClose} />;
  if (kind === "i_received") return <IReceived scope={scope} onClose={onClose} />;
  if (kind === "i_paid") return <IPaid scope={scope} projectId={picked ?? null} onClose={onClose} />;
  if (kind === "journal") return <JournalEntry scope={scope} onClose={onClose} />;
  const projectId = picked!;
  if (kind === "material_purchase") return <MaterialBillDrawer open onClose={onClose} projectId={projectId} />;
  if (kind === "material_return") return <MaterialReturnDrawer open onClose={onClose} projectId={projectId} />;
  if (kind === "material_transfer") return <Transfer projectId={projectId} onClose={onClose} />;
  if (kind === "material_sale") return <MaterialSaleDrawer projectId={projectId} onClose={onClose} />;
  if (kind === "proforma") return <ProformaFormDrawer projectId={projectId} onClose={onClose} />;
  return <SubcontractBill projectId={projectId} onClose={onClose} />;
}

function Transfer({ projectId, onClose }: { projectId: string; onClose: () => void }) {
  const project = useProject(projectId);
  return <TransferFormDrawer open onClose={onClose} projectId={projectId} projectName={project.data?.name ?? ""} />;
}

/** Money the person paid themselves: something bought on the spot, or a payment to a party. Their petty cash is offered first. */
function IPaid({ scope, projectId, onClose }: { scope: TxScope; projectId: string | null; onClose: () => void }) {
  const [toParty, setToParty] = useState(false);
  const mine = usePettyCashOptions(true);
  if (mine.isLoading) return null;
  const tabs = (
    <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="What you paid for">
      {[{ value: false, label: "Something bought" }, { value: true, label: "A party" }].map((o) => (
        <label key={o.label} className={cn("flex cursor-pointer items-center gap-2 rounded-lg px-3 py-2 text-sm ring-1 ring-inset", toParty === o.value ? "bg-brand-50 text-brand-700 ring-brand-300" : "ring-line hover:bg-surface")}>
          <input type="radio" name="i-paid" className="accent-brand-600" checked={toParty === o.value} onChange={() => setToParty(o.value)} />
          {o.label}
        </label>
      ))}
    </div>
  );
  return <TransactionFormDrawer scope={scope} type={toParty ? "payment_out" : "expense"} title="I paid" top={tabs} prefill={{ projectId, chargedToPartyId: mine.data?.[0]?.id }} onClose={onClose} />;
}

/** Money a party handed to the person: it stays with them as petty cash. Without a party of their own, it goes into a company account. */
function IReceived({ scope, onClose }: { scope: TxScope; onClose: () => void }) {
  const mine = usePettyCashOptions(true);
  if (mine.isLoading) return null;
  const me = mine.data?.[0];
  return me ? <PartyPaymentDrawer scope={scope} receiver={{ id: me.id, name: me.name }} onClose={onClose} /> : <TransactionFormDrawer scope={scope} type="payment_in" title="I received" onClose={onClose} />;
}

/** A subcontractor bills the work measured on a work order, so pick the order first. */
function SubcontractBill({ projectId, onClose }: { projectId: string; onClose: () => void }) {
  const companyId = useCompanyId();
  const [orderId, setOrderId] = useState("");
  const orders = useWorkOrders(projectId);
  if (orderId) return <WorkOrderBill projectId={projectId} orderId={orderId} onClose={onClose} />;
  const open = (orders.data ?? []).filter((o) => o.status === "open" && o.approvalStatus === "approved");
  return (
    <Dialog open onClose={onClose} closeButton title="Which work order is billed?">
      {orders.isLoading ? (
        <Spinner label="Loading work orders" />
      ) : orders.error ? (
        <ErrorState error={orders.error} onRetry={() => orders.refetch()} />
      ) : !open.length ? (
        <EmptyState title="No open work orders">
          Subcontract bills are raised for work measured on a work order.{" "}
          <Link href={`/c/${companyId}/p/${projectId}/subcontracts`} className="font-medium text-brand-700 hover:underline">Open subcontracts</Link>
        </EmptyState>
      ) : (
        <PickList rows={open.map((o) => ({ id: o.id, title: `${o.number} · ${o.title}`, hint: `${o.party.name} · ${Math.round(o.progress)}% measured`, amount: o.value }))} onPick={setOrderId} />
      )}
    </Dialog>
  );
}

function WorkOrderBill({ projectId, orderId, onClose }: { projectId: string; orderId: string; onClose: () => void }) {
  const order = useWorkOrder(projectId, orderId);
  if (order.data) return <WorkBillFormDrawer projectId={projectId} order={order.data} onClose={onClose} />;
  return (
    <Dialog open onClose={onClose} closeButton title="Subcontract bill">
      {order.error ? <ErrorState error={order.error} onRetry={() => order.refetch()} /> : <Spinner label="Loading work order" />}
    </Dialog>
  );
}

/** Journal entry: writes off what is left on one bill or invoice. */
function JournalEntry({ scope, onClose }: { scope: TxScope; onClose: () => void }) {
  const [partyId, setPartyId] = useState("");
  const [bill, setBill] = useState<(OpenBill & { type: BillType }) | null>(null);
  const bills = useOpenBills(scope, partyId, { type: "purchase" });
  const invoices = useOpenBills(scope, partyId, { type: "sales_invoice" });
  if (bill) return <WriteOffDialog scope={scope} bill={{ id: bill.id, type: bill.type, billPayment: { balanceDue: bill.balanceDue } }} onClose={onClose} />;
  const list = (rows: OpenBill[] | undefined, type: BillType) => (rows ?? []).filter((b) => b.approvalStatus === "approved").map((b) => ({ ...b, type }));
  const all = [...list(bills.data, "purchase"), ...list(invoices.data, "sales_invoice")].sort((a, b) => a.date.localeCompare(b.date));
  return (
    <Dialog open onClose={onClose} closeButton title="Journal entry" footer={<Button variant="secondary" onClick={onClose}>Cancel</Button>}>
      <div className="space-y-4 text-text">
        <p className="text-sm text-muted">Closes what will never be paid or received on a bill: a discount agreed later, a rounding difference or a bad debt. No account moves.</p>
        <PartySelect required value={partyId} onChange={setPartyId} />
        {!partyId ? null : bills.isLoading || invoices.isLoading ? (
          <Spinner label="Loading bills" />
        ) : bills.error || invoices.error ? (
          <ErrorState error={bills.error ?? invoices.error} onRetry={() => { void bills.refetch(); void invoices.refetch(); }} />
        ) : !all.length ? (
          <p className="text-sm text-muted">Nothing is due on this party’s approved bills and invoices.</p>
        ) : (
          <PickList rows={all.map((b) => ({ id: b.id, title: `${TRANSACTION_TYPE_LABELS[b.type]} ${b.reference ?? ""}`, hint: [formatDate(b.date), b.project?.name].filter(Boolean).join(" · "), amount: b.balanceDue, note: "due" }))} onPick={(id) => setBill(all.find((b) => b.id === id)!)} />
        )}
      </div>
    </Dialog>
  );
}

function PickList({ rows, onPick }: { rows: { id: string; title: string; hint: string; amount: number | null; note?: string }[]; onPick: (id: string) => void }) {
  return (
    <ul className="max-h-80 divide-y divide-line overflow-y-auto rounded-lg border border-line text-sm text-text">
      {rows.map((r) => (
        <li key={r.id}>
          <button type="button" onClick={() => onPick(r.id)} className="flex w-full items-center gap-3 px-3 py-2.5 text-left hover:bg-surface focus-visible:bg-surface focus-visible:outline-none">
            <span className="min-w-0 flex-1">
              <span className="block truncate font-medium">{r.title}</span>
              <span className="block truncate text-xs text-muted">{r.hint}</span>
            </span>
            {r.amount !== null && <span className="num text-right">{formatINR(r.amount, true)}{r.note && <span className="block text-xs text-muted">{r.note}</span>}</span>}
            <ChevronRight className="h-4 w-4 text-muted" aria-hidden />
          </button>
        </li>
      ))}
    </ul>
  );
}
