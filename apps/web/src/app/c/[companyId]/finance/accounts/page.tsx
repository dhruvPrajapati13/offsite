"use client";

import { useState } from "react";
import { toast } from "sonner";
import { ArrowLeftRight, Banknote, Landmark, Plus } from "lucide-react";
import { ACCOUNT_TYPE_LABELS } from "@offsite/shared";
import { api } from "@/lib/api";
import { useCompanyId, usePermission, useProjectFinanceOnly } from "@/lib/company";
import { formatDate, formatINR } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/overlay";
import { Card, EmptyState, ErrorState, RowMenu, Spinner } from "@/components/ui/misc";
import { RequirePermission } from "@/components/common/guard";
import { useAccounts, useInvalidateFinance, useTransfers, type AccountRow, type TransferRow } from "@/features/finance/api";
import { AccountFormDrawer, StatementDrawer, TransferDrawer } from "@/features/finance/accounts";

export default function AccountsPage() {
  return (
    <RequirePermission module="companyFinance">
      <Accounts />
    </RequirePermission>
  );
}

function Accounts() {
  const companyId = useCompanyId();
  const scoped = useProjectFinanceOnly();
  const canCreate = usePermission("companyFinance", "create") && !scoped;
  const canEdit = usePermission("companyFinance", "edit") && !scoped;
  const canDelete = usePermission("companyFinance", "delete") && !scoped;
  const accounts = useAccounts();
  const transfers = useTransfers();
  const invalidate = useInvalidateFinance();
  const [form, setForm] = useState<{ account?: AccountRow } | null>(null);
  const [transfer, setTransfer] = useState<{ fromId?: string } | null>(null);
  const [statementOf, setStatementOf] = useState<AccountRow | null>(null);
  const [toDelete, setToDelete] = useState<{ kind: "account"; row: AccountRow } | { kind: "transfer"; row: TransferRow } | null>(null);
  const [deleting, setDeleting] = useState(false);

  async function confirmDelete() {
    if (!toDelete) return;
    setDeleting(true);
    try {
      const path = toDelete.kind === "account" ? `accounts/${toDelete.row.id}` : `transfers/${toDelete.row.id}`;
      await api(`/companies/${companyId}/finance/${path}`, { method: "DELETE" });
      await invalidate();
      toast.success(toDelete.kind === "account" ? "Account deleted" : "Transfer deleted");
      setToDelete(null);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setDeleting(false);
    }
  }

  const list = accounts.data ?? [];
  const total = list.reduce((s, a) => s + a.balance, 0);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted">
          {list.length > 0 && (
            <>
              {scoped ? "Net movement on assigned projects" : "Total across accounts"} <span className="num font-semibold text-text">{formatINR(total)}</span>
            </>
          )}
        </p>
        {canCreate && (
          <div className="flex gap-2 phone:w-full phone:*:grow">
            <Button variant="secondary" onClick={() => setTransfer({})} disabled={list.length < 2}>
              <ArrowLeftRight className="h-4 w-4" /> Transfer
            </Button>
            <Button onClick={() => setForm({})}>
              <Plus className="h-4 w-4" /> Add account
            </Button>
          </div>
        )}
      </div>

      {accounts.isLoading ? (
        <Spinner label="Loading accounts" />
      ) : accounts.error ? (
        <ErrorState error={accounts.error} onRetry={() => accounts.refetch()} />
      ) : !list.length ? (
        <Card>
          <EmptyState icon={<Landmark className="h-5 w-5" />} title={scoped ? "No account activity yet" : "No bank or cash accounts yet"}>
            {scoped ? "Accounts appear here after a payment or expense on an assigned project." : "Add your bank accounts and site cash boxes. Payments and expenses can then say which account the money moved through, and balances keep themselves up to date."}
          </EmptyState>
        </Card>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {list.map((a) => (
            <Card key={a.id} className="p-5 phone:p-4">
              <div className="flex items-start justify-between gap-3">
                <div className="flex min-w-0 items-center gap-3">
                  <span className="rounded-lg bg-surface p-2 text-muted">{a.type === "cash" ? <Banknote className="h-4 w-4" /> : <Landmark className="h-4 w-4" />}</span>
                  <div className="min-w-0">
                    <p className="truncate font-medium">{a.name}</p>
                    <p className="truncate text-xs text-muted">
                      {a.type === "bank" ? [a.bankName, a.accountNumber && `••${a.accountNumber.slice(-4)}`, a.ifsc].filter(Boolean).join(" · ") || ACCOUNT_TYPE_LABELS.bank : ACCOUNT_TYPE_LABELS.cash}
                    </p>
                  </div>
                </div>
                <RowMenu
                  items={[
                    { label: "Statement", onClick: () => setStatementOf(a) },
                    { label: "Transfer from here", onClick: () => setTransfer({ fromId: a.id }), hidden: !canCreate || list.length < 2 },
                    { label: "Edit", onClick: () => setForm({ account: a }), hidden: !canEdit },
                    { label: "Delete", danger: true, onClick: () => setToDelete({ kind: "account", row: a }), hidden: !canDelete },
                  ]}
                />
              </div>
              <p className={cn("num mt-4 text-2xl font-semibold tracking-tight phone:mt-2.5", a.balance < 0 && "text-red-700")}>{formatINR(a.balance, true)}</p>
              <p className="mt-1 text-xs text-muted">
                Opening {formatINR(a.openingBalance)} · <span className="text-emerald-700">in {formatINR(a.moneyIn)}</span> ·{" "}
                <span className="text-red-700">out {formatINR(a.moneyOut)}</span>
              </p>
              {a.overLimit > 0 && (
                <p role="alert" className="mt-2 rounded-lg bg-red-50 px-3 py-2 text-xs text-red-800">
                  {formatINR(a.overLimit, true)} past its overdraft limit of {formatINR(a.overdraftLimit ?? 0)}
                </p>
              )}
              {(a.holderName || a.upiId || a.iban) && <p className="mt-2 text-xs text-muted">{[a.holderName, a.upiId && `UPI ${a.upiId}`, a.iban && `IBAN ${a.iban}`].filter(Boolean).join(" · ")}</p>}
              <button onClick={() => setStatementOf(a)} className="mt-3 text-xs font-medium text-brand-700 hover:underline phone:-mb-2 phone:mt-1 phone:py-2.5 phone:text-[13px]">
                View statement
              </button>
            </Card>
          ))}
        </div>
      )}

      {(transfers.data?.length ?? 0) > 0 && (
        <Card>
          <h2 className="border-b border-line px-4 py-3 text-sm font-semibold">Transfers</h2>
          <div className="overflow-x-auto">
            <table className="card-table w-full text-sm">
              <thead>
                <tr className="border-b border-line text-left text-xs text-muted">
                  <th className="px-4 py-2.5 font-medium">Date</th>
                  <th className="px-4 py-2.5 font-medium">From → To</th>
                  <th className="px-4 py-2.5 font-medium">Reference</th>
                  <th className="px-4 py-2.5 text-right font-medium">Amount</th>
                  <th className="w-12" />
                </tr>
              </thead>
              <tbody>
                {transfers.data!.map((t) => (
                  <tr key={t.id} className="border-b border-line last:border-0">
                    <td data-cell="meta" className="whitespace-nowrap px-4 py-2.5 text-muted">{formatDate(t.date)}</td>
                    <td data-cell="title" className="px-4 py-2.5">
                      {t.from.name} → {t.to.name}
                      {t.notes && <p className="text-xs text-muted">{t.notes}</p>}
                    </td>
                    <td data-cell={t.reference ? "meta" : undefined} className="px-4 py-2.5 text-muted">{t.reference ?? "—"}</td>
                    <td data-cell="amount" className="num px-4 py-2.5 text-right">{formatINR(t.amount, true)}</td>
                    <td data-cell="menu" className="px-2">
                      <RowMenu items={[{ label: "Delete", danger: true, onClick: () => setToDelete({ kind: "transfer", row: t }), hidden: !canDelete }]} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      <AccountFormDrawer open={!!form} account={form?.account} onClose={() => setForm(null)} />
      <TransferDrawer open={!!transfer} accounts={list} fromId={transfer?.fromId} onClose={() => setTransfer(null)} />
      <StatementDrawer key={statementOf?.id ?? "none"} account={statementOf} onClose={() => setStatementOf(null)} />
      <ConfirmDialog
        open={!!toDelete}
        onClose={() => setToDelete(null)}
        onConfirm={confirmDelete}
        loading={deleting}
        danger
        title={toDelete?.kind === "account" ? "Delete account?" : "Delete transfer?"}
        confirmLabel="Delete"
        message={
          toDelete?.kind === "account"
            ? `${toDelete.row.name} will be removed. Accounts with payments or transfers can't be deleted.`
            : "Both account balances will be updated."
        }
      />
    </div>
  );
}
