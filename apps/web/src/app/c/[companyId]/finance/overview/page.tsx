"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useEffect } from "react";
import { ArrowDownLeft, ArrowUpRight, Banknote, HandCoins, Landmark, Scale, Wallet } from "lucide-react";
import { usePermission, useProjectFinanceOnly } from "@/lib/company";
import { formatINR, formatINRShort } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Card, ErrorState, Spinner } from "@/components/ui/misc";
import { monthLabel, useFinanceOverview, type FinanceOverview } from "@/features/finance/api";

export default function FinanceOverviewPage() {
  const { companyId } = useParams<{ companyId: string }>();
  const router = useRouter();
  const canView = usePermission("companyFinance", "view");
  // Members who can only enter money land on their payment requests instead.
  useEffect(() => {
    if (!canView) router.replace(`/c/${companyId}/finance/payment-requests`);
  }, [canView, companyId, router]);
  if (!canView) return null;
  return <Overview />;
}

function Overview() {
  const { companyId } = useParams<{ companyId: string }>();
  const scoped = useProjectFinanceOnly();
  const q = useFinanceOverview();
  if (q.isLoading) return <Spinner label="Loading finance" />;
  if (q.error || !q.data) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const o = q.data;
  const base = `/c/${companyId}/finance`;

  return (
    <div className="space-y-5">
      <div className="grid gap-3 phone:grid-cols-2 phone:gap-2 sm:grid-cols-2 xl:grid-cols-4">
        <Kpi label={scoped ? "Net account movement" : "Cash & bank"} value={o.cashAndBank} icon={<Wallet className="h-4 w-4" />} hint={`Bank ${formatINRShort(o.bank)} · Cash ${formatINRShort(o.cash)}`} href={`${base}/accounts`} />
        <Kpi label="Receivables" value={o.receivables} icon={<ArrowDownLeft className="h-4 w-4" />} tone="text-emerald-700" hint="Parties owe you" href={`${base}/parties`} />
        <Kpi label="Payables" value={o.payables} icon={<ArrowUpRight className="h-4 w-4" />} tone="text-red-700" hint="You owe parties (incl. client advances)" href={`${base}/parties`} />
        <Kpi
          label="Net position"
          value={o.netPosition}
          icon={<Scale className="h-4 w-4" />}
          tone={o.netPosition >= 0 ? "text-emerald-700" : "text-red-700"}
          hint={scoped ? "Account movement + receivables − payables" : "Cash & bank + receivables − payables"}
        />
      </div>

      <div className="grid gap-5 xl:grid-cols-3">
        <Card className="p-5 xl:col-span-2">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-sm font-semibold">Money in and out, last 6 months</h2>
            <p className="text-xs text-muted">
              This month: <span className="text-emerald-700">in {formatINRShort(o.thisMonth.moneyIn)}</span> ·{" "}
              <span className="text-red-700">out {formatINRShort(o.thisMonth.moneyOut)}</span>
            </p>
          </div>
          <MonthsChart months={o.months} />
        </Card>

        <div className="space-y-5">
          <Card className="p-5">
            <h2 className="flex items-center gap-2 text-sm font-semibold">
              <HandCoins className="h-4 w-4 text-muted" /> Payment requests
            </h2>
            <dl className="mt-3 space-y-2 text-sm">
              <Row label={`Awaiting approval (${o.paymentRequests.pendingCount})`}>{formatINR(o.paymentRequests.pendingAmount)}</Row>
              <Row label={`Approved, to pay (${o.paymentRequests.toPayCount})`}>
                <span className={cn(o.paymentRequests.toPayCount > 0 && "font-medium text-amber-700")}>{formatINR(o.paymentRequests.toPayAmount)}</span>
              </Row>
            </dl>
            <Link href={`${base}/payment-requests`} className="mt-3 inline-block text-xs font-medium text-brand-700 hover:underline">
              Open payment requests
            </Link>
          </Card>
          <Card className="p-5">
            <h2 className="flex items-center gap-2 text-sm font-semibold">
              <Landmark className="h-4 w-4 text-muted" /> Accounts
            </h2>
            {o.accounts.length ? (
              <ul className="mt-3 space-y-2 text-sm">
                {o.accounts.map((a) => (
                  <li key={a.id} className="flex justify-between gap-3">
                    <span className="flex min-w-0 items-center gap-1.5 truncate">
                      {a.type === "cash" ? <Banknote className="h-3.5 w-3.5 text-muted" /> : <Landmark className="h-3.5 w-3.5 text-muted" />}
                      {a.name}
                      {a.overLimit > 0 && <span className="text-xs text-red-700">over limit</span>}
                    </span>
                    <span className={cn("num", a.balance < 0 && "text-red-700")}>{formatINR(a.balance)}</span>
                  </li>
                ))}
              </ul>
            ) : scoped ? (
              <p className="mt-2 text-sm text-muted">No account activity on your projects yet.</p>
            ) : (
              <p className="mt-2 text-sm text-muted">
                No accounts yet.{" "}
                <Link href={`${base}/accounts`} className="text-brand-700 hover:underline">
                  Add your bank and cash accounts
                </Link>{" "}
                to track balances.
              </p>
            )}
            {o.transactionsAwaitingApproval > 0 && (
              <Link href={`${base}/transactions`} className="mt-3 block text-xs text-amber-700 hover:underline">
                {o.transactionsAwaitingApproval} transaction{o.transactionsAwaitingApproval === 1 ? "" : "s"} awaiting approval
              </Link>
            )}
          </Card>
        </div>
      </div>
    </div>
  );
}

/** Paired bars per month, scaled to the largest value. */
function MonthsChart({ months }: { months: FinanceOverview["months"] }) {
  const max = Math.max(1, ...months.flatMap((m) => [m.moneyIn, m.moneyOut]));
  return (
    <div className="mt-5">
      <div className="flex h-48 items-end gap-3 border-b border-line sm:gap-6">
        {months.map((m) => (
          <div key={m.month} className="flex h-full flex-1 items-end justify-center gap-1" title={`${monthLabel(m.month)}: in ${formatINR(m.moneyIn)}, out ${formatINR(m.moneyOut)}`}>
            <div className="w-1/3 max-w-7 rounded-t bg-emerald-500/80" style={{ height: `${(m.moneyIn / max) * 100}%` }} aria-hidden />
            <div className="w-1/3 max-w-7 rounded-t bg-red-400/80" style={{ height: `${(m.moneyOut / max) * 100}%` }} aria-hidden />
          </div>
        ))}
      </div>
      <div className="mt-1.5 flex gap-3 sm:gap-6">
        {months.map((m) => (
          <p key={m.month} className="flex-1 text-center text-xs text-muted">
            {monthLabel(m.month, true)}
          </p>
        ))}
      </div>
      <p className="mt-3 flex gap-4 text-xs text-muted">
        <span className="flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-sm bg-emerald-500/80" /> Money in
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-sm bg-red-400/80" /> Money out (payments, expenses, salaries)
        </span>
      </p>
      {/* Screen-reader version of the chart */}
      <table className="sr-only">
        <caption>Money in and out by month</caption>
        <tbody>
          {months.map((m) => (
            <tr key={m.month}>
              <th>{monthLabel(m.month)}</th>
              <td>In {formatINR(m.moneyIn)}</td>
              <td>Out {formatINR(m.moneyOut)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Kpi({ label, value, icon, tone, hint, href }: { label: string; value: number; icon: React.ReactNode; tone?: string; hint?: string; href?: string }) {
  const body = (
    <>
      <p className="flex items-center gap-1.5 text-xs font-medium text-muted">
        {icon} {label}
      </p>
      <p className={cn("num mt-1.5 text-xl font-semibold tracking-tight", tone)} title={formatINR(value, true)}>
        {formatINRShort(value)}
      </p>
      {hint && <p className="mt-0.5 text-xs text-muted">{hint}</p>}
    </>
  );
  return href ? (
    <Link href={href} className="block rounded-xl border border-line bg-white p-4 shadow-xs transition-colors hover:border-brand-300">
      {body}
    </Link>
  ) : (
    <Card className="p-4">{body}</Card>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex justify-between gap-3">
      <dt className="text-muted">{label}</dt>
      <dd className="num">{children}</dd>
    </div>
  );
}
