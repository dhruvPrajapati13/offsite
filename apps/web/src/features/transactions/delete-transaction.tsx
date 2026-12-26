"use client";

import { useState } from "react";
import { toast } from "sonner";
import { api } from "@/lib/api";
import { useCompanyId, usePermission } from "@/lib/company";
import { formatDate, formatINR } from "@/lib/format";
import { ConfirmDialog } from "@/components/ui/overlay";
import { entryLabel, isSystemType, moneyModule, txBase, useInvalidateMoney, type Transaction, type TxScope } from "./api";

type Deletable = Pick<Transaction, "id" | "type" | "myType" | "viewOnly" | "isMaterial" | "workOrderId" | "equipment" | "project" | "date" | "total" | "number" | "reference">;

/**
 * Whether this person may delete the entry here. Salary entries are removed in Payroll; material bills and returns
 * through the Material routes (transfers only from the Material tab). The server has the last word.
 */
export function useCanDeleteTransaction(scope: TxScope) {
  const canDelete = usePermission(moneyModule(scope), "delete");
  return (t: Deletable | null | undefined) => {
    if (!t || !canDelete || t.viewOnly || isSystemType(t.type)) return false;
    if (t.isMaterial) return !!t.project && t.type !== "material_transfer";
    return true;
  };
}

/** "Delete transaction?" confirmation; deletes on confirm and refreshes balances and totals. */
export function DeleteTransactionDialog({
  scope,
  transaction: t,
  onClose,
  onDeleted,
}: {
  scope: TxScope;
  transaction: Deletable | null;
  onClose: () => void;
  onDeleted?: () => void;
}) {
  const companyId = useCompanyId();
  const invalidate = useInvalidateMoney();
  const [deleting, setDeleting] = useState(false);

  async function remove() {
    if (!t) return;
    setDeleting(true);
    try {
      const url = t.isMaterial ? `/companies/${companyId}/projects/${t.project!.id}/material-bills/${t.id}` : `${txBase(companyId, scope)}/${t.id}`;
      await api(url, { method: "DELETE" });
      await invalidate();
      toast.success("Transaction deleted");
      onClose();
      onDeleted?.();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setDeleting(false);
    }
  }

  return (
    <ConfirmDialog
      open={!!t}
      onClose={onClose}
      onConfirm={remove}
      loading={deleting}
      danger
      title="Delete transaction?"
      confirmLabel="Delete"
      message={
        t && (
          <>
            <strong className="text-text">
              {entryLabel(t)}
              {t.number || t.reference ? ` ${t.number ?? t.reference}` : ""} · {formatINR(t.total, true)}
            </strong>{" "}
            of {formatDate(t.date)} will be deleted. Party balances and project totals will be updated.
            {t.isMaterial && t.type === "purchase" ? " Received items it billed become unbilled again." : t.isMaterial && t.type === "sales_invoice" ? " What it sold goes back into stock." : ""}
          </>
        )
      }
    />
  );
}
