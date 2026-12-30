"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Download, Paperclip, ReceiptIndianRupee, Trash2, Truck } from "lucide-react";
import { BILL_PAYMENT_STATUS_LABELS, OTHER_PARTY_LABEL, PAYMENT_MODE_LABELS, STAFF_PAYMENT_TYPE_LABELS } from "@offsite/shared";
import { downloadFile } from "@/lib/api";
import { useCompanyId, usePermission } from "@/lib/company";
import { useOpenParam } from "@/lib/use-open-param";
import { formatDate, formatINR, formatINRShort } from "@/lib/format";
import { useIsPhone } from "@/lib/use-is-phone";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Badge, Card, EmptyState, ErrorState, LoadMore, Spinner } from "@/components/ui/misc";
import { ApprovalBadge } from "@/features/approvals/components";
import {
  amountTone,
  BILL_STATUS_TONE,
  EMPTY_FILTERS,
  entryLabel,
  shownType,
  transactionQuery,
  txBase,
  TYPE_TONE,
  useTransactions,
  type TransactionDetail,
  type TransactionFilters,
  type TransactionRow,
  moneyModule,
  type TxScope,
} from "./api";
import { AddTransactionMenu } from "./add-menu";
import type { EntryKind } from "./entry-kinds";
import { TransactionFilterBar } from "./filters";
import { useUnbilledVendors } from "@/features/materials/api";
import type { UnbilledItem } from "@/features/materials/api";
import { DeleteTransactionDialog, useCanDeleteTransaction } from "./delete-transaction";
import { MaterialBillDrawer, NewEntry, PartyPaymentDrawer, TransactionDetailDrawer, TransactionFormDrawer, UnbilledItemsDrawer } from "./lazy";
import type { PaymentPrefill } from "./transaction-form";

/**
 * Transactions list with totals, filters, export, add, and a detail drawer (opened by `?open=<id>` too).
 * In company Finance it also shows and filters by project, including office entries.
 */
export function TransactionsView({ scope }: { scope: TxScope }) {
  const companyId = useCompanyId();
  const company = !("projectId" in scope);
  const phone = useIsPhone();
  const canView = usePermission(moneyModule(scope), "view");
  const canCreate = usePermission(moneyModule(scope), "create");
  const [filters, setFilters] = useState<TransactionFilters>(EMPTY_FILTERS);
  const [adding, setAdding] = useState<EntryKind | null>(null);
  const [editing, setEditing] = useState<TransactionDetail | null>(null);
  // "+ Payment out" from a bill: the form opens prefilled, and the bill opens again once it's saved.
  const [payOut, setPayOut] = useState<(PaymentPrefill & { billId: string; type: "payment_in" | "payment_out" }) | null>(null);
  const [openId, setOpenId] = useOpenParam();
  const [exporting, setExporting] = useState(false);
  const canDeleteTx = useCanDeleteTransaction(scope);
  const canDelete = usePermission(moneyModule(scope), "delete");
  const [toDelete, setToDelete] = useState<TransactionRow | null>(null);
  const projectId = "projectId" in scope ? scope.projectId : null;
  const [showUnbilled, setShowUnbilled] = useState(false);
  const [billFrom, setBillFrom] = useState<{ partyId: string; items: UnbilledItem[] } | null>(null);
  const unbilled = useUnbilledVendors(projectId ?? "", !!projectId && canCreate);
  const unbilledCount = unbilled.data?.reduce((s, v) => s + v.count, 0) ?? 0;
  const list = useTransactions(scope, filters);
  const data = list.data;
  const filtered = Object.values(filters).some(Boolean);
  // The forms wait for the list, so loading them doesn't slow it down; asking for one brings them at once.
  const formsReady = !list.isLoading || !!openId || showUnbilled;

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
    <div className="space-y-5">
      {data?.summary && (
        <div className="grid grid-cols-2 gap-3 phone:grid-cols-6 phone:gap-2 phone:*:col-span-2 phone:[&>:nth-child(n+4)]:col-span-3 lg:grid-cols-5">
          <Stat label="Money in" value={data.summary.moneyIn} tone="text-emerald-700" />
          <Stat label="Money out" value={data.summary.moneyOut} hint="Petty cash counts when given, not when spent" hintOnPhone={false} />
          <Stat label="Net" value={data.summary.net} tone={data.summary.net >= 0 ? "text-money-in" : "text-red-700"} />
          <Stat label="Purchases" value={data.summary.purchases} hint={`Input GST ${formatINRShort(data.summary.inputGst)}`} />
          <Stat
            label="Expenses"
            value={data.summary.expenses}
            hint={`Sales ${formatINRShort(data.summary.sales)} · Output GST ${formatINRShort(data.summary.outputGst)}`}
          />
        </div>
      )}

      <div className="flex flex-wrap items-end justify-between gap-3 phone:gap-2">
        <div className="phone:grow">
          <TransactionFilterBar scope={scope} filters={filters} onChange={setFilters} />
        </div>
        <div className="ml-auto flex flex-wrap justify-end gap-2 phone:contents phone:*:grow">
          {canView && (
            <Button variant="secondary" onClick={exportXlsx} loading={exporting}>
              <Download className="h-4 w-4" /> Export
            </Button>
          )}
          {projectId && canCreate && (
            <Button variant="secondary" onClick={() => setShowUnbilled(true)} title="Unbilled material items" aria-label={`Unbilled material items (${unbilledCount})`}>
              <Truck className="h-4 w-4" /> Unbilled
              <span className={cn("rounded-full px-1.5 text-xs", unbilledCount ? "bg-brand-600 text-white" : "bg-surface text-muted")}>{unbilledCount}</span>
            </Button>
          )}
          {canCreate && <AddTransactionMenu scope={scope} onPick={setAdding} />}
        </div>
      </div>

      {data?.ownOnly && <p className="text-xs text-muted">You can see the entries you added and the money given to you.</p>}
      {data?.summary && (
        <p className="-mt-2 text-xs text-muted">
          Cards, rows and export follow the filters. Cards count approved entries only.
          {list.rows.some((t) => t.myType) && " They are the company’s totals: money given to you shows as Payment in below, and counts there as Money out."}
        </p>
      )}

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
                  <th className="px-4 py-2.5 font-medium">Date</th>
                  <th className="px-4 py-2.5 font-medium">Type</th>
                  {company && <th className="hidden px-4 py-2.5 font-medium lg:table-cell">Project</th>}
                  <th className="px-4 py-2.5 font-medium">Party</th>
                  <th className="hidden px-4 py-2.5 font-medium md:table-cell">Reference</th>
                  <th className="px-4 py-2.5 text-right font-medium">Amount</th>
                  <th className="w-12 px-2 py-2.5" aria-label="Attachments" />
                  {canDelete && <th className="w-10 px-1 py-2.5" aria-label="Actions" />}
                </tr>
              </thead>
              <tbody>
                {list.rows.map((t) => (
                  <tr
                    key={t.id}
                    tabIndex={0}
                    onClick={() => setOpenId(t.id)}
                    onKeyDown={(e) => e.key === "Enter" && setOpenId(t.id)}
                    className={cn(
                      "cursor-pointer border-b border-line last:border-0 hover:bg-surface/70 focus:bg-surface/70 focus:outline-none",
                      t.approvalStatus === "rejected" && "opacity-60",
                    )}
                  >
                    <td data-cell="meta" className="whitespace-nowrap px-4 py-2.5 text-muted phone:order-1 phone:truncate">
                      {formatDate(t.date)}
                      {phone && company && ` · ${t.project?.name ?? "Company (office)"}`}
                    </td>
                    <td data-cell="meta" className="px-4 py-2.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge tone={TYPE_TONE[shownType(t)]}>{entryLabel(t)}</Badge>
                        <ApprovalBadge status={t.approvalStatus} waitingOn={t.waitingOn} />
                      </div>
                    </td>
                    {company && (
                      <td className="hidden max-w-48 truncate px-4 py-2.5 lg:table-cell">{t.project?.name ?? <span className="text-muted">Company (office)</span>}</td>
                    )}
                    <td data-cell="title" className="max-w-56 truncate px-4 py-2.5 phone:font-medium">
                      {t.type === "party_payment" ? `${t.chargedTo?.name ?? "—"} → ${t.party?.name ?? "—"}` : (t.myType ? t.createdByName ?? "Company (office)" : t.party?.name) ?? (
                        <>
                          {t.otherParty && OTHER_PARTY_LABEL}
                          <span className="text-muted">{t.otherParty ? t.notes && ` · ${t.notes}` : t.notes ?? "—"}</span>
                        </>
                      )}
                    </td>
                    <td className="hidden px-4 py-2.5 text-muted md:table-cell">
                      {t.number ?? t.reference ?? "—"}
                      {t.number && t.reference && <span className="block text-xs">{t.reference}</span>}
                    </td>
                    <td data-cell="side" className={cn("num whitespace-nowrap px-4 py-2.5 text-right font-medium", amountTone(shownType(t)))}>
                      {formatINR(t.total, true)}
                      {t.billPayment && t.approvalStatus !== "rejected" ? (
                        <Badge tone={BILL_STATUS_TONE[t.billPayment.status]} className="mt-1 block w-fit ml-auto">
                          {BILL_PAYMENT_STATUS_LABELS[t.billPayment.status]}
                        </Badge>
                      ) : t.paymentMode || t.staffPaymentType ? (
                        <span className="mt-1 block text-xs font-normal text-muted">
                          {[t.paymentMode && (PAYMENT_MODE_LABELS[t.paymentMode as keyof typeof PAYMENT_MODE_LABELS] ?? t.paymentMode), t.staffPaymentType && STAFF_PAYMENT_TYPE_LABELS[t.staffPaymentType]]
                            .filter(Boolean)
                            .join(" · ")}
                        </span>
                      ) : null}
                    </td>
                    <td className="px-2 py-2.5 text-xs text-muted">
                      {t.attachmentCount > 0 && (
                        <span className="inline-flex items-center gap-0.5" title={`${t.attachmentCount} attachment(s)`}>
                          <Paperclip className="h-3.5 w-3.5" /> {t.attachmentCount}
                        </span>
                      )}
                    </td>
                    {canDelete && (
                      <td className="px-1 py-2.5 text-right">
                        {canDeleteTx(t) && (
                          <button
                            type="button"
                            aria-label="Delete transaction"
                            title="Delete"
                            onClick={(e) => {
                              e.stopPropagation();
                              setToDelete(t);
                            }}
                            onKeyDown={(e) => e.stopPropagation()}
                            className="rounded-md p-1.5 text-muted transition-colors hover:bg-red-50 hover:text-red-700"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        )}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
            <LoadMore list={list} />
          </div>
        )}
      </Card>

      <DeleteTransactionDialog
        scope={scope}
        transaction={toDelete}
        onClose={() => setToDelete(null)}
        onDeleted={() => toDelete?.id === openId && setOpenId(null)}
      />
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
            onPayOut={(bill) => {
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

function Stat({ label, value, tone, hint, hintOnPhone = true }: { label: string; value: number; tone?: string; hint?: string; hintOnPhone?: boolean }) {
  return (
    <Card className="p-4 phone:px-3 phone:py-2.5 lg:p-5">
      <p className="text-[13px] text-muted">{label}</p>
      <p className={cn("num mt-2 text-2xl font-semibold tracking-[-0.015em] phone:mt-0.5 phone:text-lg", tone)} title={formatINR(value, true)}>
        {formatINRShort(value)}
      </p>
      {hint && <p className={cn("mt-1 text-xs text-muted phone:mt-0.5 phone:text-[11px]", !hintOnPhone && "phone:hidden")}>{hint}</p>}
    </Card>
  );
}
