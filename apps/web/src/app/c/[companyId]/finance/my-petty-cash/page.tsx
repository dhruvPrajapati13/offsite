"use client";

import { useState } from "react";
import { Plus, Wallet } from "lucide-react";
import { STAFF_PAYMENT_TYPE_LABELS, type TransactionType } from "@offsite/shared";
import { usePermission, useSiteStaff } from "@/lib/company";
import { formatINR } from "@/lib/format";
import { usePreload } from "@/lib/load-part";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Card, EmptyState, ErrorState, Spinner } from "@/components/ui/misc";
import { useMyPettyCash, type LedgerEntry } from "@/features/finance/api";
import { loadMoneyForms, NewEntry, TransactionFormDrawer } from "@/features/transactions/lazy";
import type { PaymentPrefill } from "@/features/transactions/transaction-form";

const COMPANY_SCOPE = { company: true } as const;

/**
 * A staff member's own petty cash: what the company gave them, what they spent from it, and what is left.
 * They are linked by mobile number: a staff party with the same number as their login.
 */
export default function MyPettyCashPage() {
  const q = useMyPettyCash();
  const canCreate = usePermission("companyFinance", "create");
  const [adding, setAdding] = useState<{ type: TransactionType; prefill: PaymentPrefill } | null>(null);
  const site = useSiteStaff();
  const [ownMoney, setOwnMoney] = useState<"i_paid" | "i_received" | null>(null);
  usePreload(loadMoneyForms);

  if (q.isLoading) return <Spinner label="Loading your petty cash" />;
  if (q.error || !q.data) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  if (!q.data.accounts.length) {
    return (
      <Card>
        <EmptyState icon={<Wallet className="h-5 w-5" />} title="No petty cash with you">
          When the office gives you petty cash, it shows here. Your Admin links you by adding you as a Staff party with the same mobile number as your login.
        </EmptyState>
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      {q.data.accounts.map((a) => (
        <section key={a.party.id} className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-3">
            <Card className="p-4 sm:col-span-1">
              <p className="text-[13px] text-muted">{q.data.accounts.length > 1 ? `${a.party.name} · balance` : "Petty cash with you"}</p>
              <p className={cn("num mt-1 text-2xl font-semibold tracking-[-0.015em]", a.pettyCash < 0 && "text-red-700")}>{formatINR(a.pettyCash, true)}</p>
              {a.pettyCash < 0 && <p className="mt-1 text-xs text-red-700">You spent more than you were given; the office owes you this.</p>}
            </Card>
            <Card className="p-4">
              <p className="text-[13px] text-muted">Given to you</p>
              <p className="num mt-1 text-xl font-semibold text-emerald-700">{formatINR(a.given, true)}</p>
              {a.returned > 0 && <p className="mt-1 text-xs text-muted">Returned {formatINR(a.returned, true)}</p>}
            </Card>
            <Card className="p-4">
              <p className="text-[13px] text-muted">Spent</p>
              <p className="num mt-1 text-xl font-semibold">{formatINR(a.spent, true)}</p>
            </Card>
          </div>

          {canCreate && site && (
            <div className="flex flex-wrap gap-2">
              <Button onClick={() => setOwnMoney("i_paid")}>
                <Plus className="h-4 w-4" /> I paid
              </Button>
              <Button variant="secondary" onClick={() => setOwnMoney("i_received")}>
                <Plus className="h-4 w-4" /> I received
              </Button>
            </div>
          )}
          {canCreate && !site && (
            <div className="flex flex-wrap gap-2">
              <Button onClick={() => setAdding({ type: "expense", prefill: { chargedToPartyId: a.party.id } })}>
                <Plus className="h-4 w-4" /> Add site expense
              </Button>
              <Button variant="secondary" onClick={() => setAdding({ type: "payment_out", prefill: { chargedToPartyId: a.party.id } })}>
                <Plus className="h-4 w-4" /> Pay someone
              </Button>
            </div>
          )}

          <Card>
            {!a.entries.length ? (
              <EmptyState title="Nothing yet" />
            ) : (
              <ul>
                {a.entries.map((e) => (
                  <Row key={e.id} entry={e} />
                ))}
              </ul>
            )}
          </Card>
        </section>
      ))}
      <p className="text-xs text-muted">Entries waiting for approval are shown but don&rsquo;t change your balance until they&rsquo;re approved. The Admin is told about everything you spend.</p>
      {ownMoney && <NewEntry kind={ownMoney} scope={COMPANY_SCOPE} onClose={() => setOwnMoney(null)} />}
      {adding && <TransactionFormDrawer scope={COMPANY_SCOPE} type={adding.type} prefill={adding.prefill} onClose={() => setAdding(null)} />}
    </div>
  );
}

/** Money in (given to them) shows green; spending shows as a minus. */
function Row({ entry: e }: { entry: LedgerEntry }) {
  const d = new Date(`${e.date}T00:00:00`);
  const incoming = e.category === "received";
  const returned = e.type === "payment_in";
  return (
    <li className="flex items-start gap-4 border-b border-line px-4 py-3 last:border-0">
      <span className="w-12 shrink-0 border-r border-line pr-3 text-center leading-tight">
        <span className="block text-base font-semibold">{d.getDate()}</span>
        <span className="block text-xs text-muted">{d.toLocaleString("en-IN", { month: "short" })}</span>
        <span className="block text-[11px] text-muted">{d.getFullYear()}</span>
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-xs text-muted">{e.project?.name ?? "Company (office)"}</span>
        <span className="block truncate font-medium">{incoming && e.type !== "party_payment" ? `Given by ${e.createdByName ?? "the office"}` : returned ? "Returned to the office" : e.title}</span>
        {(e.notes || e.reference) && <span className="block truncate text-xs text-muted">{[e.reference, e.notes].filter(Boolean).join(" · ")}</span>}
      </span>
      <span className="shrink-0 text-right">
        <span className={cn("num block font-medium", incoming ? "text-emerald-700" : "text-text", e.approvalStatus === "pending" && "opacity-60")}>
          {incoming ? "+" : "−"}
          {formatINR(e.total, true)}
        </span>
        <span className={cn("block text-xs", e.approvalStatus === "pending" ? "text-amber-700" : "text-muted")}>
          {e.approvalStatus === "pending" ? "Pending approval" : e.staffPaymentType ? STAFF_PAYMENT_TYPE_LABELS[e.staffPaymentType] : e.category === "expense" ? "Site expense" : "Paid"}
        </span>
      </span>
    </li>
  );
}
