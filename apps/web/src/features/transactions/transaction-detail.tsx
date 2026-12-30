"use client";

import { useState } from "react";
import Link from "next/link";
import { ChevronRight, Pencil, Plus, Trash2 } from "lucide-react";
import { BILL_PAYMENT_STATUS_LABELS, OTHER_PARTY_LABEL, partyTypeLabel, PAYMENT_MODE_LABELS, STAFF_PAYMENT_TYPE_LABELS, TRANSACTION_TYPE_LABELS, WRITE_OFF_KIND_LABELS } from "@offsite/shared";
import { useCompanyId, usePermission } from "@/lib/company";
import { formatDate, formatINR } from "@/lib/format";
import { useIsPhone } from "@/lib/use-is-phone";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Drawer } from "@/components/ui/overlay";
import { Badge, ErrorState, Spinner } from "@/components/ui/misc";
import { useMasters } from "@/features/settings/api";
import { AttachmentList } from "@/features/site/attachments";
import { ReceiptDocuments } from "@/features/materials/receipt-docs";
import { HistoryPanel } from "@/features/audit/history";
import { ApprovalBadge, ApprovalPanel } from "@/features/approvals/components";
import { PaymentRequestFormDrawer } from "@/features/finance/payment-requests";
import { BILL_STATUS_TONE, entryLabel, isSystemType, isWriteOff, moneyModule, shownType, TYPE_TONE, useTransaction, type TransactionDetail, type TxScope } from "./api";
import { SettlementDrawer } from "./settlement-editor";
import { WriteOffDialog } from "./write-off";
import { DeleteTransactionDialog, useCanDeleteTransaction } from "./delete-transaction";

const modeLabel = (m: string | null) => (m ? PAYMENT_MODE_LABELS[m as keyof typeof PAYMENT_MODE_LABELS] ?? m : null);

/** Read-only view of one transaction with its approval, and Edit and Delete actions. */
export function TransactionDetailDrawer({
  scope,
  transactionId,
  onClose,
  onEdit,
  onPayOut,
  onOpen,
}: {
  scope: TxScope;
  transactionId: string | null;
  onClose: () => void;
  onEdit: (t: TransactionDetail) => void;
  /** "+ Payment out" on a bill, or "+ Payment in" on an invoice, with a balance due. */
  onPayOut?: (bill: TransactionDetail) => void;
  /** Opens another transaction (a payment of the bill, or a bill the payment settled). */
  onOpen?: (id: string) => void;
}) {
  const companyId = useCompanyId();
  const query = useTransaction(scope, transactionId);
  const costCodes = useMasters("cost-codes");
  const canEdit = usePermission(moneyModule(scope), "edit");
  const phone = useIsPhone();
  const canDeleteTx = useCanDeleteTransaction(scope);
  const [confirm, setConfirm] = useState(false);
  const [requesting, setRequesting] = useState(false);
  const canRequest = usePermission(moneyModule(scope), "create");
  const [writingOff, setWritingOff] = useState(false);
  const [settling, setSettling] = useState(false);
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
  const t = query.data;
  // Salary entries are posted by Payroll and changed there; material entries in the Material section.
  const system = !!t && isSystemType(t.type);
  const material = !!t?.isMaterial;
  // A BOQ invoice is changed on the BOQ, where its quantities are checked.
  const showEdit = canEdit && !t?.viewOnly && !system && !material && !t?.boqId && !t?.workOrderId && !(t && isWriteOff(t.type));
  const sale = t?.type === "sales_invoice";
  const perLineGst = material || !!t?.boqId || !!t?.workOrderId;
  const showDelete = canDeleteTx(t);
  const canSettle = canEdit && !!t?.party && !t.viewOnly && t.approvalStatus !== "rejected";
  const title = t ? entryLabel(t) : "Transaction";
  const overdue = !!t?.dueDate && t.dueDate < today && (t.billPayment?.balanceDue ?? 0) > 0;

  const costCode = t?.costCodeId ? costCodes.data?.find((c) => c.id === t.costCodeId) : null;

  return (
    <>
      <Drawer
        open={!!transactionId}
        onClose={onClose}
        title={title}
        description={t ? `${t.number ? `${t.number} · ` : ""}${formatDate(t.date)}${t.reference ? ` · ${t.reference}` : ""}` : undefined}
        width="max-w-2xl"
        footer={
          t && (showEdit || showDelete) ? (
            <>
              {showDelete && (
                <Button variant="outline-danger" onClick={() => setConfirm(true)}>
                  <Trash2 className="h-4 w-4" /> Delete
                </Button>
              )}
              {showEdit && (
                <Button onClick={() => onEdit(t)}>
                  <Pencil className="h-4 w-4" /> Edit
                </Button>
              )}
            </>
          ) : undefined
        }
      >
        {query.isLoading ? (
          <Spinner label="Loading transaction" />
        ) : query.error || !t ? (
          <ErrorState error={query.error} onRetry={() => query.refetch()} />
        ) : (
          <div className="space-y-6 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <span className="flex flex-wrap items-center gap-2">
                <Badge tone={TYPE_TONE[shownType(t)]}>{title}</Badge>
                {t.billPayment && <Badge tone={BILL_STATUS_TONE[t.billPayment.status]}>{BILL_PAYMENT_STATUS_LABELS[t.billPayment.status]}</Badge>}
                <ApprovalBadge status={t.approvalStatus} />
              </span>
              <p className="num text-2xl font-semibold">{formatINR(t.total, true)}</p>
            </div>

            {t.approvalStatus !== "approved" && (
              <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">
                {t.approvalStatus === "pending"
                  ? "Waiting for approval. It doesn’t count in balances and totals until it’s approved."
                  : "Rejected. It doesn’t count in balances and totals; edit it to send it for approval again."}
              </p>
            )}
            {system && <p className="rounded-lg bg-surface px-3 py-2 text-xs text-muted">Posted by Payroll. Change it from the payroll run.</p>}
            {t.boqId && t.project && (
              <p className="rounded-lg bg-surface px-3 py-2 text-xs text-muted">
                Raised from a BOQ.{" "}
                <Link href={`/c/${companyId}/p/${t.project.id}/boq/${t.boqId}/bill/${t.id}`} className="font-medium text-brand-700 hover:underline">
                  Open the bill
                </Link>{" "}
                to edit or print it.
              </p>
            )}
            {t.workOrderId && t.project && (
              <p className="rounded-lg bg-surface px-3 py-2 text-xs text-muted">
                Raised from a subcontract.{" "}
                <Link href={`/c/${companyId}/p/${t.project.id}/subcontracts/${t.workOrderId}`} className="font-medium text-brand-700 hover:underline">
                  Open the work order
                </Link>{" "}
                to edit it.
              </p>
            )}
            {material && (
              <p className="rounded-lg bg-surface px-3 py-2 text-xs text-muted">
                {t.type === "material_transfer"
                  ? "Material sent to another project (for information; it doesn’t change balances). Delete it from the Material tab’s recent entries."
                  : sale
                    ? "Sold from site stock; it can be deleted but not edited. Deleting it puts the material back in stock."
                    : t.type === "material_return"
                      ? "Sent back from site stock; it can be deleted but not edited. Deleting it puts the material back in stock."
                      : "Made in the Material section; it can be deleted but not edited. Received items it billed become unbilled again."}
              </p>
            )}

            <dl className="grid grid-cols-2 gap-x-6 gap-y-3">
              <Item label="Project">{t.project?.name ?? "Company (office)"}</Item>
              {t.type === "party_payment" ? (
                <Item label="Paid by">{t.chargedTo ? `${t.chargedTo.name} (${partyTypeLabel(t.chargedTo)})` : "—"}</Item>
              ) : t.chargedTo ? (
                <Item label="Paid from">Petty cash of {t.chargedTo.name}</Item>
              ) : (
                <Item label="Account">{t.account?.name ?? "—"}</Item>
              )}
              {t.myType ? (
                <Item label={t.myType === "payment_in" ? "Received from" : "Returned to"}>{t.createdByName ?? "Company (office)"}</Item>
              ) : (
                <Item label={t.type === "party_payment" ? "Received by" : "Party"}>{t.party ? `${t.party.name} (${partyTypeLabel(t.party)})` : t.otherParty ? OTHER_PARTY_LABEL : "—"}</Item>
              )}
              <Item label="Date">{formatDate(t.date)}</Item>
              {t.number && <Item label={t.type.startsWith("payment") ? "Payment number" : "Number"}>{t.number}</Item>}
              <Item label={t.type === "purchase" ? "Bill no." : sale ? "Invoice no." : "Reference"}>{t.reference ?? "—"}</Item>
              {t.dueDate && <Item label="Due date"><span className={cn(overdue && "font-medium text-red-700")}>{formatDate(t.dueDate)}{overdue && " · overdue"}</span></Item>}
              {t.writeOffKind && <Item label="Reason">{WRITE_OFF_KIND_LABELS[t.writeOffKind]}</Item>}
              {t.equipment && <Item label="Equipment">{t.equipment.name} ({t.equipment.code})</Item>}
              {(t.periodFrom || t.periodTo) && <Item label="Hired for">{formatDate(t.periodFrom ?? null)} to {formatDate(t.periodTo ?? null)}</Item>}
              {t.task && <Item label="Task">{t.task.name}</Item>}
              <Item label="Payment mode">{t.paymentMode ? PAYMENT_MODE_LABELS[t.paymentMode as keyof typeof PAYMENT_MODE_LABELS] : "—"}</Item>
              {t.chequeDate && <Item label="Cheque date">{formatDate(t.chequeDate)}</Item>}
              {t.staffPaymentType && <Item label="Payment type">{STAFF_PAYMENT_TYPE_LABELS[t.staffPaymentType]}</Item>}
              <Item label="Cost code">{costCode ? `${costCode.code} · ${costCode.name}` : "—"}</Item>
              <Item label="Added by">
                {t.createdByName ?? "—"} <span className="text-muted">· {formatDate(t.createdAt)}</span>
              </Item>
            </dl>

            {t.items.length > 0 && (
              <div className="overflow-x-auto rounded-lg border border-line">
                <table className="card-table w-full text-sm">
                  <thead>
                    <tr className="border-b border-line text-left text-xs text-muted">
                      <th className="px-3 py-2 font-medium">Item</th>
                      <th className="px-3 py-2 text-right font-medium">Qty</th>
                      <th className="px-3 py-2 text-right font-medium">Rate</th>
                      {perLineGst && <th className="px-3 py-2 text-right font-medium">GST</th>}
                      <th className="px-3 py-2 text-right font-medium">Amount</th>
                    </tr>
                  </thead>
                  <tbody>
                    {t.items.map((i) => (
                      <tr key={i.id} className="border-b border-line last:border-0">
                        <td data-cell="title" className="px-3 py-2">{i.description}</td>
                        <td data-cell="meta" className="num px-3 py-2 text-right">
                          {i.quantity} {i.unit}
                          {phone && ` × ${formatINR(i.rate, true)}${i.discount ? ` −${i.discount}%` : ""}`}
                        </td>
                        <td className="num px-3 py-2 text-right">
                          {formatINR(i.rate, true)}
                          {!!i.discount && <span className="block text-xs text-muted">−{i.discount}%</span>}
                        </td>
                        {perLineGst && <td data-cell="status" data-before="GST" className="num px-3 py-2 text-right">{i.gstRate ?? 0}%</td>}
                        <td data-cell="amount" className="num px-3 py-2 text-right">{formatINR(i.amount, true)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <dl className="ml-auto max-w-xs space-y-1 rounded-lg bg-surface px-4 py-3 phone:max-w-none">
              <Total label="Subtotal">{formatINR(t.subtotal, true)}</Total>
              {t.igst > 0 && <Total label={perLineGst ? "IGST" : `IGST (${t.gstRate}%)`}>{formatINR(t.igst, true)}</Total>}
              {perLineGst && (t.cgst > 0 || t.sgst > 0) && (
                <>
                  <Total label="CGST">{formatINR(t.cgst, true)}</Total>
                  <Total label="SGST">{formatINR(t.sgst, true)}</Total>
                </>
              )}
              {!!t.extras?.charges && <Total label="Additional charges">{formatINR(t.extras.charges, true)}</Total>}
              {!!t.extras?.discount && <Total label="Discount">−{formatINR(t.extras.discount, true)}</Total>}
              {!!t.extras?.deduction && <Total label="Deduction">−{formatINR(t.extras.deduction, true)}</Total>}
              {!!t.extras?.roundOff && <Total label="Round off">{formatINR(t.extras.roundOff, true)}</Total>}
              {!perLineGst && t.gstRate > 0 && !t.igst && (
                <>
                  <Total label={`CGST (${t.gstRate / 2}%)`}>{formatINR(t.cgst, true)}</Total>
                  <Total label={`SGST (${t.gstRate / 2}%)`}>{formatINR(t.sgst, true)}</Total>
                </>
              )}
              <div className="flex justify-between border-t border-line pt-1.5 font-semibold">
                <dt>Total</dt>
                <dd className="num">{formatINR(t.total, true)}</dd>
              </div>
              {t.billPayment && (
                <>
                  <Total label={sale ? "Received" : "Settled amount"}>
                    {formatINR(t.billPayment.settled, true)}
                    {canSettle && (
                      <button type="button" onClick={() => setSettling(true)} className="ml-2 font-medium text-brand-700 hover:underline phone:-my-2 phone:py-2" aria-label="View settled amount">
                        View
                      </button>
                    )}
                  </Total>
                  {t.billPayment.retentionHeld > 0 && <Total label="Retention held">{formatINR(t.billPayment.retentionHeld, true)}</Total>}
                  <div className={cn("-mx-2 mt-1 flex justify-between rounded-md px-2 py-1.5 font-semibold", t.billPayment.balanceDue > 0 ? "bg-red-50 text-red-800" : "bg-emerald-50 text-emerald-800")}>
                    <dt>Balance due</dt>
                    <dd className="num">{formatINR(t.billPayment.balanceDue, true)}</dd>
                  </div>
                </>
              )}
            </dl>

            {t.billPayment && t.billPayment.balanceDue > 0 && t.party && t.approvalStatus !== "rejected" && canRequest && (
              <div className="ml-auto flex max-w-xs flex-col gap-2 phone:max-w-none">
                {onPayOut && (
                  <Button onClick={() => onPayOut(t)}>
                    <Plus className="h-4 w-4" /> {sale ? "Payment in" : "Payment out"}
                  </Button>
                )}
                {canRequest && t.project && !sale && (
                  <Button variant="secondary" onClick={() => setRequesting(true)}>
                    <Plus className="h-4 w-4" /> Payment request
                  </Button>
                )}
                {canEdit && t.approvalStatus === "approved" && (
                  <Button variant="ghost" onClick={() => setWritingOff(true)}>
                    Write off the balance
                  </Button>
                )}
              </div>
            )}

            {t.billPayment && t.billPayment.payments.length > 0 && (
              <div>
                <h3 className="mb-2 text-xs font-medium text-muted">Payments and adjustments (hisab)</h3>
                <ul className="divide-y divide-line rounded-lg border border-line">
                  {t.billPayment.payments.map((p) => (
                    <LinkRow key={p.id} onClick={onOpen ? () => onOpen(p.id) : undefined}>
                      <span className="min-w-0 flex-1">
                        <span className="flex flex-wrap items-center gap-1.5">
                          {TRANSACTION_TYPE_LABELS[p.type]}{p.number ?? p.reference ? <span className="text-muted">#{p.number ?? p.reference}</span> : null}
                          {p.approvalStatus !== "approved" && <ApprovalBadge status={p.approvalStatus} />}
                        </span>
                        <span className="block text-xs text-muted">
                          {formatDate(p.date)}
                          {modeLabel(p.paymentMode) ? ` · ${modeLabel(p.paymentMode)}` : ""}
                        </span>
                      </span>
                      <span className="num font-medium">{formatINR(p.amount, true)}</span>
                    </LinkRow>
                  ))}
                </ul>
              </div>
            )}

            {t.settles.length > 0 && (
              <div>
                <h3 className="mb-2 text-xs font-medium text-muted">Bills settled</h3>
                <ul className="divide-y divide-line rounded-lg border border-line">
                  {t.settles.map((b) => (
                    <LinkRow key={b.billId} onClick={onOpen ? () => onOpen(b.billId) : undefined}>
                      <span className="min-w-0 flex-1">
                        {TRANSACTION_TYPE_LABELS[b.billType]}{b.reference ? <span className="text-muted"> #{b.reference}</span> : null}
                        <span className="block text-xs text-muted">
                          {formatDate(b.date)} · Bill {formatINR(b.billTotal, true)}
                        </span>
                      </span>
                      <span className="num font-medium">{formatINR(b.amount, true)}</span>
                    </LinkRow>
                  ))}
                </ul>
                {t.type !== "party_payment" && t.total > t.settles.reduce((s, b) => s + b.amount, 0) + 0.005 && (
                  <p className="mt-1.5 text-xs text-muted">
                    {formatINR(t.total - t.settles.reduce((s, b) => s + b.amount, 0), true)} kept as an advance {t.type === "payment_in" ? "from" : "to"} the party.
                  </p>
                )}
              </div>
            )}

            {t.notes && (
              <div>
                <h3 className="text-xs font-medium text-muted">Notes</h3>
                <p className="mt-1 whitespace-pre-wrap">{t.notes}</p>
              </div>
            )}
            <ApprovalPanel docType="transaction" docId={t.id} alsoInvalidate={[["transactions", companyId], ["finance", companyId], ["parties", companyId], ["projects", companyId]]} />

            {t.attachments.length > 0 && (
              <div>
                <h3 className="mb-2 text-xs font-medium text-muted">Attachments</h3>
                <AttachmentList files={t.attachments} />
              </div>
            )}
            {!!t.receipts?.length && <ReceiptDocuments receipts={t.receipts} />}
            <HistoryPanel recordId={t.id} />
          </div>
        )}
      </Drawer>
      {t && t.party && t.project && (
        <PaymentRequestFormDrawer
          open={requesting}
          onClose={() => setRequesting(false)}
          prefill={{ kind: "bill", billId: t.id, projectId: t.project.id, partyId: t.party.id, amount: t.billPayment?.balanceDue ?? t.total, purpose: `Payment for ${title.toLowerCase()}${t.reference ? ` ${t.reference}` : ""}` }}
        />
      )}
      {settling && t?.billPayment && <SettlementDrawer scope={scope} billId={t.id} title={[title, t.reference, t.party?.name].filter(Boolean).join(" · ")} onClose={() => setSettling(false)} />}
      {writingOff && t?.billPayment && <WriteOffDialog scope={scope} bill={t} onClose={() => setWritingOff(false)} />}
      <DeleteTransactionDialog scope={scope} transaction={confirm ? t ?? null : null} onClose={() => setConfirm(false)} onDeleted={onClose} />
    </>
  );
}

function Item({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-xs text-muted">{label}</dt>
      <dd className="mt-0.5">{children}</dd>
    </div>
  );
}

function Total({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex justify-between text-muted">
      <dt>{label}</dt>
      <dd className="num text-text">{children}</dd>
    </div>
  );
}

function LinkRow({ onClick, children }: { onClick?: () => void; children: React.ReactNode }) {
  if (!onClick) return <li className="flex items-center gap-3 px-3 py-2.5">{children}</li>;
  return (
    <li>
      <button type="button" onClick={onClick} className="flex w-full items-center gap-3 px-3 py-2.5 text-left hover:bg-surface/70">
        {children}
        <ChevronRight className="h-4 w-4 text-muted" aria-hidden />
      </button>
    </li>
  );
}
