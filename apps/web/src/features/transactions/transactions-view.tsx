"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Download, Paperclip, ReceiptIndianRupee, Truck } from "lucide-react";
import { PAYMENT_MODE_LABELS, round2, STAFF_PAYMENT_TYPE_LABELS } from "@offsite/shared";
import { downloadFile } from "@/lib/api";
import { useCompanyId, usePermission, useSiteStaff } from "@/lib/company";
import { useOpenParam } from "@/lib/use-open-param";
import { formatINR, formatINRShort, formatMoney } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Badge, Card, EmptyState, ErrorState, LoadMore, Spinner } from "@/components/ui/misc";
import { ApprovalBadge } from "@/features/approvals/components";
import {
  BILL_STATUS_TONE,
  EMPTY_FILTERS,
  entryLabel,
  shownType,
  transactionQuery,
  txBase,
  useTransactions,
  type TransactionDetail,
  type TransactionFilters,
  type TransactionRow,
  type TransactionSummary,
  moneyModule,
  type TxScope,
} from "./api";
import { useProjectTabs } from "@/features/projects/tabs";
import { AddTransactionMenu } from "./add-menu";
import type { EntryKind } from "./entry-kinds";
import { entryDetails, entryName, EntryTile } from "./entry-look";
import { TransactionFilterBar } from "./filters";
import { useUnbilledVendors } from "@/features/materials/api";
import type { UnbilledItem } from "@/features/materials/api";
import { MaterialBillDrawer, NewEntry, PartyPaymentDrawer, TransactionDetailDrawer, TransactionFormDrawer, UnbilledItemsDrawer } from "./lazy";
import type { PaymentPrefill } from "./transaction-form";

/**
 * Transactions list with totals, filters, export, add, and a detail drawer (opened by `?open=<id>` too).
 * In company Finance it also shows and filters by project, including office entries.
 */
export function TransactionsView({ scope }: { scope: TxScope }) {
  const companyId = useCompanyId();
  const company = !("projectId" in scope);
  const canView = usePermission(moneyModule(scope), "view");
  const canCreate = usePermission(moneyModule(scope), "create");
  // Supervisors get the list and their own few entries; totals and company payments are for the office.
  const site = useSiteStaff();
  const [filters, setFilters] = useState<TransactionFilters>(EMPTY_FILTERS);
  const [adding, setAdding] = useState<EntryKind | null>(null);
  const [editing, setEditing] = useState<TransactionDetail | null>(null);
  // "+ Payment out" from a bill: the form opens prefilled, and the bill opens again once it's saved.
  const [payOut, setPayOut] = useState<(PaymentPrefill & { billId: string; type: "payment_in" | "payment_out" }) | null>(null);
  const [openId, setOpenId] = useOpenParam();
  const [exporting, setExporting] = useState(false);
  const projectId = "projectId" in scope ? scope.projectId : null;
  const [showUnbilled, setShowUnbilled] = useState(false);
  const [billFrom, setBillFrom] = useState<{ partyId: string; items: UnbilledItem[] } | null>(null);
  const showUnbilledButton = useProjectTabs().some((t) => t.slug === "material") && !!projectId && canCreate;
  const unbilled = useUnbilledVendors(projectId ?? "", showUnbilledButton);
  const unbilledCount = unbilled.data?.reduce((s, v) => s + v.count, 0) ?? 0;
  const list = useTransactions(scope, filters);
  const data = list.data;
  const filtered = Object.values(filters).some(Boolean);
  // The forms wait for the list, so loading them doesn't slow it down; asking for one brings them at once.
  const formsReady = !list.isLoading || !!openId || showUnbilled;

  // Said only when it matters, so the page stays quiet.
  const notes = [
    filtered && "Totals and export follow the filters.",
    list.rows.some((t) => t.approvalStatus !== "approved") && "Totals leave out entries that aren’t approved.",
    list.rows.some((t) => t.myType) && "Totals are the company’s: money given to you shows as Payment in below, and counts there as Out.",
  ].filter(Boolean);

  async function exportXlsx() {
    setExporting(true);
    try {
      await downloadFile(`${txBase(companyId, scope)}/export${transactionQuery(filters)}`, "transactions.xlsx");
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setExporting(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3 phone:gap-2">
        {!site && data?.summary && <Totals summary={data.summary} />}
        <div className="ml-auto flex flex-wrap justify-end gap-2 phone:contents phone:*:grow">
          <TransactionFilterBar scope={scope} filters={filters} onChange={setFilters} />
          {canView && (
            <Button variant="secondary" onClick={exportXlsx} loading={exporting}>
              <Download className="h-4 w-4" /> Export
            </Button>
          )}
          {showUnbilledButton && (
            <Button variant="secondary" onClick={() => setShowUnbilled(true)} title="Unbilled material items" aria-label={`Unbilled material items (${unbilledCount})`}>
              <Truck className="h-4 w-4" /> Unbilled
              <span className={cn("rounded-full px-1.5 text-xs", unbilledCount ? "bg-brand-600 text-white" : "bg-surface text-muted")}>{unbilledCount}</span>
            </Button>
          )}
          {canCreate && <AddTransactionMenu scope={scope} onPick={setAdding} />}
        </div>
      </div>

      {data?.ownOnly && <p className="text-xs text-muted">You can see the entries you added and the money given to you.</p>}
      {!site && data?.summary && notes.length > 0 && <p className="text-xs text-muted">{notes.join(" ")}</p>}

      <Card>
        {list.isLoading ? (
          <Spinner label="Loading transactions" />
        ) : list.error ? (
          <ErrorState error={list.error} onRetry={() => list.refetch()} />
        ) : !list.rows.length ? (
          <EmptyState icon={<ReceiptIndianRupee className="h-5 w-5" />} title={filtered ? "No transactions match these filters" : "No transactions yet"}>
            {filtered
              ? "Try different filters."
              : canCreate
                ? company
                  ? "Record office expenses here, or entries for any project."
                  : "Record payments, purchase bills and site expenses for this project."
                : undefined}
          </EmptyState>
        ) : (
          <div className="overflow-x-auto">
            <table className="card-table w-full text-sm">
              <thead>
                <tr className="border-b border-line text-left text-xs text-muted">
                  <th colSpan={2} className="px-4 py-2.5 font-medium">Party</th>
                  <th className="px-4 py-2.5 font-medium">Details</th>
                  <th className="px-4 py-2.5 text-right font-medium">Amount</th>
                </tr>
              </thead>
              <tbody>
                {list.rows.map((t) => (
                  <Row key={t.id} entry={t} company={company} onOpen={() => setOpenId(t.id)} />
                ))}
              </tbody>
            </table>
            <LoadMore list={list} />
          </div>
        )}
      </Card>

      {formsReady && (
        <>
          <TransactionDetailDrawer
            scope={scope}
            transactionId={openId}
            onClose={() => setOpenId(null)}
            onEdit={(t) => {
              setOpenId(null);
              setEditing(t);
            }}
            onOpen={setOpenId}
            onPayOut={site ? undefined : (bill) => {
              setOpenId(null);
              setPayOut({
                type: bill.type === "sales_invoice" ? "payment_in" : "payment_out",
                billId: bill.id,
                partyId: bill.party!.id,
                projectId: bill.project?.id ?? null,
                amount: bill.billPayment?.balanceDue ?? bill.total,
                billIds: [bill.id],
                notes: `${bill.type === "sales_invoice" ? "Received against invoice" : `Payment for ${entryLabel(bill).toLowerCase()}`}${bill.reference ? ` ${bill.reference}` : ""}`,
              });
            }}
          />
          {projectId && (
            <>
              <MaterialBillDrawer
                open={!!billFrom}
                onClose={() => setBillFrom(null)}
                projectId={projectId}
                partyId={billFrom?.partyId}
                items={billFrom?.items}
              />
              <UnbilledItemsDrawer
                open={showUnbilled}
                onClose={() => setShowUnbilled(false)}
                projectId={projectId}
                onNext={(partyId, items) => {
                  setShowUnbilled(false);
                  setBillFrom({ partyId, items });
                }}
              />
            </>
          )}
          {editing?.type === "party_payment" ? (
            <PartyPaymentDrawer scope={scope} transaction={editing} onClose={() => setEditing(null)} />
          ) : (
            <TransactionFormDrawer scope={scope} type={null} transaction={editing ?? undefined} onClose={() => setEditing(null)} />
          )}
        </>
      )}
      {adding && <NewEntry key={adding} kind={adding} scope={scope} onClose={() => setAdding(null)} />}
      {payOut && (
        <TransactionFormDrawer
          scope={scope}
          type={payOut.type}
          prefill={payOut}
          onClose={() => setPayOut(null)}
          onSaved={() => setOpenId(payOut.billId)}
        />
      )}
    </div>
  );
}

/** One entry: who, what for and how much. The rest is in the drawer it opens. */
function Row({ entry: t, company, onOpen }: { entry: TransactionRow; company: boolean; onOpen: () => void }) {
  const name = entryName(t);
  const label = entryLabel(t);
  const details = entryDetails(t);
  const number = t.number ?? t.reference;
  const kind = [name !== label && label, t.staffPaymentType && STAFF_PAYMENT_TYPE_LABELS[t.staffPaymentType], number && `#${number}`].filter(Boolean).join(" · ");
  const bill = t.approvalStatus !== "rejected" ? t.billPayment : null;
  return (
    <tr
      tabIndex={0}
      onClick={onOpen}
      onKeyDown={(e) => e.key === "Enter" && onOpen()}
      className={cn("cursor-pointer border-b border-line last:border-0 hover:bg-surface/70 focus:bg-surface/70 focus:outline-none", t.approvalStatus === "rejected" && "opacity-60")}
    >
      <td data-cell="check" className="w-px py-2.5 pl-4">
        <EntryTile entry={t} />
      </td>
      <td data-cell="title" className="w-2/5 px-3 py-2.5">
        <span className="font-medium phone:line-clamp-2">{name}</span>
        <span className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted">
          {kind}
          {t.attachmentCount > 0 && (
            <span className="inline-flex items-center gap-0.5" title={`${t.attachmentCount} attachment(s)`}>
              <Paperclip className="h-3 w-3" aria-hidden /> {t.attachmentCount}
            </span>
          )}
          <ApprovalBadge status={t.approvalStatus} waitingOn={t.waitingOn} />
        </span>
      </td>
      <td data-cell={company || details ? "wide" : undefined} className="max-w-md px-4 py-2.5 phone:text-[13px] phone:text-text-2">
        {company && <span className="block phone:truncate">{t.project?.name ?? "Company (office)"}</span>}
        {details ? <span className={cn("line-clamp-2 phone:line-clamp-1", company && "text-xs text-muted")}>{details}</span> : !company && <span className="text-muted">—</span>}
      </td>
      <td data-cell="amount" className="whitespace-nowrap px-4 py-2.5 text-right">
        <span className={cn("num block font-semibold", shownType(t) === "payment_in" && "text-money-in")}>{formatMoney(t.total)}</span>
        {bill ? (
          <Badge tone={BILL_STATUS_TONE[bill.status]} className="mt-1">
            {bill.status === "paid" ? "Paid" : bill.balanceDue === t.total ? "Unpaid" : `Unpaid ${formatMoney(bill.balanceDue)}`}
          </Badge>
        ) : t.paymentMode ? (
          <Badge className="mt-1">{PAYMENT_MODE_LABELS[t.paymentMode as keyof typeof PAYMENT_MODE_LABELS] ?? t.paymentMode}</Badge>
        ) : null}
      </td>
    </tr>
  );
}

/** Cash in hand from these entries, and what they earn: before GST, like the margin on the project's dashboard. */
function Totals({ summary: s }: { summary: TransactionSummary }) {
  const sales = round2(s.sales - s.outputGst);
  const cost = round2(s.purchases + s.expenses + (s.salaries ?? 0) - s.inputGst);
  return (
    <div className="flex gap-3 phone:grid phone:w-full phone:grid-cols-2 phone:gap-2">
      <Total label="Balance" value={s.net} parts={[["In", s.moneyIn], ["Out", s.moneyOut]]} />
      <Total label="Margin" hint="before GST" value={round2(sales - cost)} parts={[["Sales", sales], ["Expense", cost]]} />
    </div>
  );
}

function Total({ label, hint, value, parts }: { label: string; hint?: string; value: number; parts: [string, number][] }) {
  return (
    <Card className="min-w-56 px-4 py-3 phone:min-w-0 phone:px-3 phone:py-2.5">
      <p className="text-[13px] text-muted">
        {label} {hint && <span className="text-xs">({hint})</span>}
      </p>
      <p className={cn("num mt-0.5 text-xl font-semibold tracking-[-0.015em] phone:text-lg", value > 0 && "text-money-in", value < 0 && "text-red-700")} title={formatINR(value, true)}>
        {formatINRShort(value)}
      </p>
      <p className="mt-1 flex gap-x-4 text-xs text-muted phone:flex-col">
        {parts.map(([name, amount]) => (
          <span key={name} title={formatINR(amount, true)} className="whitespace-nowrap phone:flex phone:justify-between">
            {name} <span className="num font-medium text-text-2">{formatINRShort(amount)}</span>
          </span>
        ))}
      </p>
    </Card>
  );
}
