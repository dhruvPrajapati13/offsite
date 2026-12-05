"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Pencil, Trash2 } from "lucide-react";
import { PARTY_TYPE_LABELS, PAYMENT_MODE_LABELS, TRANSACTION_TYPE_LABELS } from "@offsite/shared";
import { api } from "@/lib/api";
import { useCompanyId, usePermission } from "@/lib/company";
import { formatDate, formatINR } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { ConfirmDialog, Drawer } from "@/components/ui/overlay";
import { Badge, ErrorState, Spinner } from "@/components/ui/misc";
import { useMasters } from "@/features/settings/api";
import { AttachmentList } from "@/features/site/attachments";
import { ApprovalBadge, ApprovalPanel } from "@/features/approvals/components";
import { isSystemType, TYPE_TONE, txBase, useInvalidateMoney, useTransaction, type TransactionDetail, type TxScope } from "./api";

/** Read-only view of one transaction with its approval, and Edit and Delete actions. */
export function TransactionDetailDrawer({
  scope,
  transactionId,
  onClose,
  onEdit,
}: {
  scope: TxScope;
  transactionId: string | null;
  onClose: () => void;
  onEdit: (t: TransactionDetail) => void;
}) {
  const companyId = useCompanyId();
  const query = useTransaction(scope, transactionId);
  const costCodes = useMasters("cost-codes");
  const canEdit = usePermission("finance", "edit");
  const canDelete = usePermission("finance", "delete");
  const invalidate = useInvalidateMoney();
  const [confirm, setConfirm] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const t = query.data;
  // Salary entries are posted by Payroll and changed there.
  const system = !!t && isSystemType(t.type);
  const showEdit = canEdit && !system;
  const showDelete = canDelete && !system;

  async function remove() {
    if (!t) return;
    setDeleting(true);
    try {
      await api(`${txBase(companyId, scope)}/${t.id}`, { method: "DELETE" });
      await invalidate();
      toast.success("Transaction deleted");
      setConfirm(false);
      onClose();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setDeleting(false);
    }
  }

  const costCode = t?.costCodeId ? costCodes.data?.find((c) => c.id === t.costCodeId) : null;

  return (
    <>
      <Drawer
        open={!!transactionId}
        onClose={onClose}
        title={t ? TRANSACTION_TYPE_LABELS[t.type] : "Transaction"}
        description={t ? `${formatDate(t.date)}${t.reference ? ` · ${t.reference}` : ""}` : undefined}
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
                <Badge tone={TYPE_TONE[t.type]}>{TRANSACTION_TYPE_LABELS[t.type]}</Badge>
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

            <dl className="grid grid-cols-2 gap-x-6 gap-y-3">
              <Item label="Project">{t.project?.name ?? "Company (office)"}</Item>
              <Item label="Account">{t.account?.name ?? "—"}</Item>
              <Item label="Party">{t.party ? `${t.party.name} (${PARTY_TYPE_LABELS[t.party.type]})` : "—"}</Item>
              <Item label="Date">{formatDate(t.date)}</Item>
              <Item label="Reference">{t.reference ?? "—"}</Item>
              <Item label="Payment mode">{t.paymentMode ? PAYMENT_MODE_LABELS[t.paymentMode as keyof typeof PAYMENT_MODE_LABELS] : "—"}</Item>
              <Item label="Cost code">{costCode ? `${costCode.code} · ${costCode.name}` : "—"}</Item>
              <Item label="Added by">
                {t.createdByName ?? "—"} <span className="text-muted">· {formatDate(t.createdAt)}</span>
              </Item>
            </dl>

            {t.items.length > 0 && (
              <div className="overflow-x-auto rounded-lg border border-line">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-line text-left text-xs text-muted">
                      <th className="px-3 py-2 font-medium">Item</th>
                      <th className="px-3 py-2 text-right font-medium">Qty</th>
                      <th className="px-3 py-2 text-right font-medium">Rate</th>
                      <th className="px-3 py-2 text-right font-medium">Amount</th>
                    </tr>
                  </thead>
                  <tbody>
                    {t.items.map((i) => (
                      <tr key={i.id} className="border-b border-line last:border-0">
                        <td className="px-3 py-2">{i.description}</td>
                        <td className="num px-3 py-2 text-right">
                          {i.quantity} {i.unit}
                        </td>
                        <td className="num px-3 py-2 text-right">{formatINR(i.rate, true)}</td>
                        <td className="num px-3 py-2 text-right">{formatINR(i.amount, true)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <dl className="ml-auto max-w-xs space-y-1 rounded-lg bg-surface px-4 py-3">
              <Total label="Subtotal">{formatINR(t.subtotal, true)}</Total>
              {t.gstRate > 0 && (
                <>
                  <Total label={`CGST (${t.gstRate / 2}%)`}>{formatINR(t.cgst, true)}</Total>
                  <Total label={`SGST (${t.gstRate / 2}%)`}>{formatINR(t.sgst, true)}</Total>
                </>
              )}
              <div className="flex justify-between border-t border-line pt-1.5 font-semibold">
                <dt>Total</dt>
                <dd className="num">{formatINR(t.total, true)}</dd>
              </div>
            </dl>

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
          </div>
        )}
      </Drawer>
      <ConfirmDialog
        open={confirm}
        onClose={() => setConfirm(false)}
        onConfirm={remove}
        loading={deleting}
        danger
        title="Delete transaction?"
        confirmLabel="Delete"
        message="Party balances and project totals will be updated."
      />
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
