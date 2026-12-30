"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { HardHat, Receipt } from "lucide-react";
import { api } from "@/lib/api";
import { usePermission } from "@/lib/company";
import { formatDate, formatINR } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/form";
import { ConfirmDialog } from "@/components/ui/overlay";
import { Badge, Card, EmptyState, ErrorState, Spinner } from "@/components/ui/misc";
import { localIso, useContractors, useInvalidatePayroll, useSettlements, type ContractorRow } from "@/features/payroll/api";

const firstOfMonth = () => {
  const d = new Date();
  return localIso(new Date(d.getFullYear(), d.getMonth(), 1));
};

/** Turns labour attendance into purchase bills from each labour contractor, once per day worked. */
export default function ContractorsPage() {
  const { companyId } = useParams<{ companyId: string }>();
  const [from, setFrom] = useState(firstOfMonth());
  const [to, setTo] = useState(localIso());
  const valid = !!from && !!to && to >= from;
  const rows = useContractors(from, to, valid);
  const history = useSettlements();
  const invalidate = useInvalidatePayroll();
  const canCreate = usePermission("payroll", "create");
  const [settling, setSettling] = useState<ContractorRow | null>(null);
  const [saving, setSaving] = useState(false);

  async function settle() {
    if (!settling) return;
    setSaving(true);
    try {
      const res = await api<{ amount: number }>(`/companies/${companyId}/payroll/contractors/settle`, {
        method: "POST",
        body: { partyId: settling.partyId, projectId: settling.projectId, from, to },
      });
      await invalidate();
      toast.success(`Bill of ${formatINR(res.amount)} added to ${settling.projectName}`);
      setSettling(null);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  const unbilled = rows.data?.reduce((s, r) => s + r.wages, 0) ?? 0;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-wrap items-end gap-3 phone:grid phone:w-full phone:grid-cols-2">
          <Field label="From">{(p) => <Input {...p} type="date" className="w-40 phone:w-full" value={from} max={to} onChange={(e) => setFrom(e.target.value)} />}</Field>
          <Field label="To">{(p) => <Input {...p} type="date" className="w-40 phone:w-full" value={to} min={from} max={localIso()} onChange={(e) => setTo(e.target.value)} />}</Field>
        </div>
        <p className="text-sm text-muted">
          Not yet billed: <span className="num font-medium text-text">{formatINR(unbilled)}</span>
        </p>
      </div>

      <Card className="overflow-x-auto">
        {!valid ? (
          <EmptyState title="Pick a date range" />
        ) : rows.isLoading ? (
          <Spinner label="Working out labour wages" />
        ) : rows.error ? (
          <ErrorState error={rows.error} onRetry={() => rows.refetch()} />
        ) : !rows.data?.length ? (
          <EmptyState icon={<HardHat className="h-5 w-5" />} title="No labour attendance in these dates">
            Labour attendance is marked by name on each project’s Attendance tab.
          </EmptyState>
        ) : (
          <table className="card-table w-full min-w-[720px] text-sm">
            <thead>
              <tr className="border-b border-line text-left text-xs text-muted">
                <th className="px-4 py-2.5 font-medium">Contractor</th>
                <th className="px-4 py-2.5 font-medium">Project</th>
                <th className="px-4 py-2.5 text-right font-medium">Workers</th>
                <th className="px-4 py-2.5 text-right font-medium">Man-days</th>
                <th className="px-4 py-2.5 text-right font-medium">To bill</th>
                <th className="px-4 py-2.5 text-right font-medium">Already billed</th>
                <th className="w-36" />
              </tr>
            </thead>
            <tbody>
              {rows.data.map((r) => (
                <tr key={`${r.partyId}:${r.projectId}`} className="border-b border-line last:border-0">
                  <td className="px-4 py-2.5 font-medium" data-cell="title">{r.partyName}</td>
                  <td className="px-4 py-2.5" data-cell="meta">
                    <Link href={`/c/${companyId}/p/${r.projectId}/attendance`} className="hover:text-brand-700">
                      {r.projectName}
                    </Link>
                  </td>
                  <td className="num px-4 py-2.5 text-right">{r.workers || "—"}</td>
                  <td className="num px-4 py-2.5 text-right phone:text-muted" data-cell={r.manDays ? "status" : undefined} data-after="man-days">{r.manDays || "—"}</td>
                  <td className="num px-4 py-2.5 text-right font-medium" data-cell="amount">{r.wages ? formatINR(r.wages) : "—"}</td>
                  <td className="num px-4 py-2.5 text-right text-muted" data-label={r.settledWages ? "Already billed" : undefined}>{r.settledWages ? `${formatINR(r.settledWages)} · ${r.settledManDays} days` : "—"}</td>
                  <td className="px-3 py-2 text-right" data-cell="wide">
                    {canCreate && r.wages > 0 && (
                      <Button size="sm" variant="secondary" className="phone:w-full" onClick={() => setSettling(r)}>
                        <Receipt className="h-3.5 w-3.5" /> Create bill
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>

      <section>
        <h2 className="mb-2 text-sm font-semibold">Bills created</h2>
        <Card className="overflow-x-auto">
          {history.isLoading ? (
            <Spinner label="Loading" />
          ) : !history.data?.length ? (
            <p className="px-4 py-6 text-center text-sm text-muted">No labour bills yet.</p>
          ) : (
            <table className="card-table w-full min-w-[640px] text-sm">
              <thead>
                <tr className="border-b border-line text-left text-xs text-muted">
                  <th className="px-4 py-2.5 font-medium">Contractor</th>
                  <th className="px-4 py-2.5 font-medium">Project</th>
                  <th className="px-4 py-2.5 font-medium">Period</th>
                  <th className="px-4 py-2.5 text-right font-medium">Man-days</th>
                  <th className="px-4 py-2.5 text-right font-medium">Amount</th>
                  <th className="px-4 py-2.5 font-medium">Bill</th>
                </tr>
              </thead>
              <tbody>
                {history.data.map((s) => (
                  <tr key={s.id} className="border-b border-line last:border-0">
                    <td className="px-4 py-2.5" data-cell="title">{s.partyName}</td>
                    <td className="px-4 py-2.5" data-cell="meta">{s.projectName}</td>
                    <td className="px-4 py-2.5 text-muted" data-cell="meta">
                      {formatDate(s.from)} – {formatDate(s.to)}
                    </td>
                    <td className="num px-4 py-2.5 text-right">{s.manDays}</td>
                    <td className="num px-4 py-2.5 text-right" data-cell="amount">{formatINR(s.amount)}</td>
                    <td className="px-4 py-2.5" data-cell="status">
                      <Link href={`/c/${companyId}/p/${s.projectId}/transaction?open=${s.transactionId}`} className="hover:underline">
                        <Badge tone={s.billStatus === "approved" ? "green" : s.billStatus === "pending" ? "amber" : "red"}>
                          {s.billStatus === "approved" ? "Posted" : s.billStatus === "pending" ? "Awaiting approval" : s.billStatus === "rejected" ? "Rejected" : "Deleted"}
                        </Badge>
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      </section>

      <ConfirmDialog
        open={!!settling}
        onClose={() => setSettling(null)}
        onConfirm={settle}
        loading={saving}
        title="Create labour bill?"
        confirmLabel="Create bill"
        message={
          settling && (
            <>
              A purchase bill of <strong className="text-text">{formatINR(settling.wages)}</strong> from {settling.partyName} for {settling.manDays} man-days on{" "}
              {settling.projectName} ({formatDate(from)} – {formatDate(to)}). These days won’t be billed again.
            </>
          )
        }
      />
    </div>
  );
}
