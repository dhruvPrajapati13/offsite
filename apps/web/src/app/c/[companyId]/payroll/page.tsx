"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { CalendarCheck, Plus } from "lucide-react";
import { api, ApiError } from "@/lib/api";
import { usePermission } from "@/lib/company";
import { formatDate, formatINR } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/form";
import { Dialog } from "@/components/ui/overlay";
import { Badge, Card, EmptyState, ErrorState, Spinner } from "@/components/ui/misc";
import { currentMonth, previousMonth, RUN_STATUS, useInvalidatePayroll, useRuns, type PayrollRunDetail } from "@/features/payroll/api";

export default function PayrollRunsPage() {
  const { companyId } = useParams<{ companyId: string }>();
  const runs = useRuns();
  const canCreate = usePermission("payroll", "create");
  const [creating, setCreating] = useState(false);

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted">One run per month. Pay is worked out from staff attendance, leave, week-offs and holidays.</p>
        {canCreate && (
          <Button className="phone:w-full" onClick={() => setCreating(true)}>
            <Plus className="h-4 w-4" /> New payroll run
          </Button>
        )}
      </div>
      <Card>
        {runs.isLoading ? (
          <Spinner label="Loading payroll runs" />
        ) : runs.error ? (
          <ErrorState error={runs.error} onRetry={() => runs.refetch()} />
        ) : !runs.data?.length ? (
          <EmptyState icon={<CalendarCheck className="h-5 w-5" />} title="No payroll runs yet">
            Set salaries in Salary setup, then start a run for a month.
          </EmptyState>
        ) : (
          <table className="card-table w-full text-sm">
            <thead>
              <tr className="border-b border-line text-left text-xs text-muted">
                <th className="px-4 py-2.5 font-medium">Month</th>
                <th className="px-4 py-2.5 font-medium">Status</th>
                <th className="px-4 py-2.5 text-right font-medium">People</th>
                <th className="hidden px-4 py-2.5 text-right font-medium md:table-cell">Gross</th>
                <th className="hidden px-4 py-2.5 text-right font-medium md:table-cell">Deductions</th>
                <th className="px-4 py-2.5 text-right font-medium">Net pay</th>
                <th className="hidden px-4 py-2.5 font-medium lg:table-cell">Paid on</th>
              </tr>
            </thead>
            <tbody>
              {runs.data.map((r) => (
                <tr key={r.id} className="border-b border-line last:border-0 hover:bg-surface/70 phone:relative">
                  <td className="px-4 py-3" data-cell="title">
                    <Link href={`/c/${companyId}/payroll/runs/${r.id}`} className="font-medium hover:text-brand-700 phone:after:absolute phone:after:inset-0">
                      {r.monthLabel}
                    </Link>
                  </td>
                  <td className="px-4 py-3" data-cell="meta">
                    <Badge tone={RUN_STATUS[r.status].tone}>{RUN_STATUS[r.status].label}</Badge>
                  </td>
                  <td className="num px-4 py-3 text-right phone:text-muted" data-cell="status" data-after={r.people === 1 ? "person" : "people"}>{r.people}</td>
                  <td className="num hidden px-4 py-3 text-right md:table-cell">{formatINR(r.totalGross)}</td>
                  <td className="num hidden px-4 py-3 text-right text-muted md:table-cell">{formatINR(r.totalDeductions)}</td>
                  <td className="num px-4 py-3 text-right font-medium" data-cell="amount">{formatINR(r.totalNet)}</td>
                  <td className="hidden px-4 py-3 text-muted lg:table-cell">{r.paidAt ? formatDate(r.paidAt) : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
      <NewRunDialog open={creating} onClose={() => setCreating(false)} />
    </div>
  );
}

function NewRunDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { companyId } = useParams<{ companyId: string }>();
  const router = useRouter();
  const invalidate = useInvalidatePayroll();
  const [month, setMonth] = useState(previousMonth());
  const [error, setError] = useState<string | undefined>();
  const [saving, setSaving] = useState(false);
  const thisMonth = currentMonth();

  async function create() {
    setSaving(true);
    setError(undefined);
    try {
      const run = await api<PayrollRunDetail>(`/companies/${companyId}/payroll/runs`, { method: "POST", body: { month } });
      await invalidate();
      toast.success(`Payroll for ${run.monthLabel} worked out`);
      onClose();
      router.push(`/c/${companyId}/payroll/runs/${run.id}`);
    } catch (e) {
      // The API's message says what's wrong with the month (already run, in the future, nobody set up).
      if (e instanceof ApiError && e.status === 400) setError(e.message);
      else toast.error((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="New payroll run"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={create} loading={saving} disabled={!month}>
            Work out pay
          </Button>
        </>
      }
    >
      <div className="space-y-3 text-text">
        <Field label="Month" required error={error} hint={month === thisMonth ? "This month isn’t over: days still to come are counted as paid." : undefined}>
          {(p) => <Input {...p} type="month" max={thisMonth} value={month} onChange={(e) => setMonth(e.target.value)} />}
        </Field>
        <p className="text-xs text-muted">Everyone with a salary or daily rate is included. You can review and adjust before submitting for approval.</p>
      </div>
    </Dialog>
  );
}
