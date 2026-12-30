"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { ArrowLeft, Printer } from "lucide-react";
import { amountInWords, round2 } from "@offsite/shared";
import { formatDate, formatINR } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { ErrorState, Spinner } from "@/components/ui/misc";
import { usePayslip } from "@/features/payroll/api";

/** Only the payslip is printed: the app shell and buttons are hidden. */
const PRINT_CSS = `
@media print {
  @page { size: A4; margin: 14mm; }
  body * { visibility: hidden !important; }
  #payslip, #payslip * { visibility: visible !important; }
  #payslip { position: absolute; inset: 0 auto auto 0; width: 100%; box-shadow: none !important; border: 0 !important; }
}`;

export default function PayslipPage() {
  const { companyId, runId, itemId } = useParams<{ companyId: string; runId: string; itemId: string }>();
  const slip = usePayslip(itemId);

  if (slip.isLoading) return <Spinner label="Loading payslip" />;
  if (slip.error || !slip.data) return <ErrorState error={slip.error} onRetry={() => slip.refetch()} />;
  const s = slip.data;
  const e = s.employee;
  const deductions = [
    ...s.deductions,
    ...(s.tds ? [{ name: "TDS (income tax)", amount: s.tds }] : []),
    ...(s.advanceRecovery ? [{ name: "Salary advance recovery", amount: s.advanceRecovery }] : []),
    ...(s.adjustment < 0 ? [{ name: "Other deduction", amount: -s.adjustment }] : []),
  ];
  const earnings = [...s.earnings, ...(s.adjustment > 0 ? [{ name: "Additional pay", amount: s.adjustment }] : [])];
  const totalEarnings = round2(earnings.reduce((t, x) => t + x.amount, 0));
  const totalDeductions = round2(deductions.reduce((t, x) => t + x.amount, 0));
  const rows = Math.max(earnings.length, deductions.length);

  return (
    <div className="mx-auto max-w-3xl">
      <style>{PRINT_CSS}</style>
      <div className="mb-4 flex items-center justify-between gap-3">
        <Link href={`/c/${companyId}/payroll/runs/${runId}`} className="inline-flex items-center gap-1 text-xs text-muted hover:text-text">
          <ArrowLeft className="h-3.5 w-3.5" /> Back to payroll run
        </Link>
        <Button variant="secondary" onClick={() => window.print()}>
          <Printer className="h-4 w-4" /> Print or save as PDF
        </Button>
      </div>

      <article id="payslip" className="rounded-xl border border-line bg-white p-8 phone:p-4 text-sm text-text shadow-xs">
        <header className="flex items-start justify-between gap-6 border-b border-line pb-5">
          <div className="flex items-start gap-3">
            {s.company.logoUrl && <img src={s.company.logoUrl} alt="" className="h-12 w-12 rounded object-contain" />}
            <div>
              <h1 className="text-lg font-semibold">{s.company.name}</h1>
              {s.company.address && <p className="max-w-sm text-xs text-muted">{s.company.address}</p>}
              {s.company.gstin && <p className="text-xs text-muted">GSTIN {s.company.gstin}</p>}
            </div>
          </div>
          <div className="text-right">
            <p className="text-xs font-medium text-muted">Payslip</p>
            <p className="text-base font-semibold">{s.monthLabel}</p>
            {s.paidAt && <p className="text-xs text-muted">Paid {formatDate(s.paidAt)}</p>}
          </div>
        </header>

        <section className="grid grid-cols-2 gap-x-8 gap-y-1.5 phone:grid-cols-1 border-b border-line py-5 text-[13px]">
          <Detail label="Name">{e.name}</Detail>
          <Detail label="Designation">{e.designation ?? "—"}</Detail>
          <Detail label="Department">{e.department ?? "—"}</Detail>
          <Detail label="Branch">{e.branch ?? "—"}</Detail>
          <Detail label="Date of joining">{e.joiningDate ? formatDate(e.joiningDate) : "—"}</Detail>
          <Detail label="Pay basis">{s.wageType === "daily" ? `${formatINR(s.rate)} per day` : `${formatINR(s.rate)} per month`}</Detail>
          <Detail label="Bank">{e.bankName ? `${e.bankName}${e.bankAccount ? ` · ${e.bankAccount}` : ""}` : "—"}</Detail>
          <Detail label="IFSC">{e.ifsc ?? "—"}</Detail>
          <Detail label="PAN">{e.pan ?? "—"}</Detail>
          <Detail label="UAN / ESI">{[e.uan, e.esiNumber].filter(Boolean).join(" / ") || "—"}</Detail>
        </section>

        <section className="border-b border-line py-5">
          <h2 className="mb-2 text-xs font-medium text-muted">Attendance</h2>
          <div className="grid grid-cols-4 gap-2 text-center sm:grid-cols-8">
            {[
              ["Days", s.daysInMonth],
              ["Payable", s.payableDays],
              ["Present", s.presentDays],
              ["Half days", s.halfDays],
              ["Paid leave", s.paidLeaveDays],
              ["Unpaid", s.unpaidLeaveDays + s.absentDays],
              ["Week-offs", s.weekOffDays],
              ["Holidays", s.holidayDays],
            ].map(([label, v]) => (
              <div key={label} className="rounded-md border border-line px-1 py-1.5">
                <p className="num font-semibold">{v}</p>
                <p className="text-[10px] text-muted">{label}</p>
              </div>
            ))}
          </div>
          {s.overtimeHours > 0 && <p className="mt-2 text-xs text-muted">Overtime: {s.overtimeHours} hours</p>}
        </section>

        <table className="mt-5 w-full border border-line text-[13px] phone:text-[11px] phone:[&_td]:px-1.5 phone:[&_th]:px-1.5">
          <thead>
            <tr className="bg-surface text-left text-xs text-muted">
              <th className="px-3 py-2 font-medium">Earnings</th>
              <th className="px-3 py-2 text-right font-medium">Amount</th>
              <th className="border-l border-line px-3 py-2 font-medium">Deductions</th>
              <th className="px-3 py-2 text-right font-medium">Amount</th>
            </tr>
          </thead>
          <tbody>
            {Array.from({ length: rows }, (_, i) => (
              <tr key={i} className="border-t border-line">
                <td className="px-3 py-1.5">{earnings[i]?.name ?? ""}</td>
                <td className="num px-3 py-1.5 text-right">{earnings[i] ? formatINR(earnings[i].amount, true) : ""}</td>
                <td className="border-l border-line px-3 py-1.5">{deductions[i]?.name ?? ""}</td>
                <td className="num px-3 py-1.5 text-right">{deductions[i] ? formatINR(deductions[i].amount, true) : ""}</td>
              </tr>
            ))}
            <tr className="border-t border-line bg-surface font-medium">
              <td className="px-3 py-2">Total earnings</td>
              <td className="num px-3 py-2 text-right">{formatINR(totalEarnings, true)}</td>
              <td className="border-l border-line px-3 py-2">Total deductions</td>
              <td className="num px-3 py-2 text-right">{formatINR(totalDeductions, true)}</td>
            </tr>
          </tbody>
        </table>

        <section className="mt-5 flex flex-wrap items-end justify-between gap-4 rounded-lg bg-brand-50 px-4 py-3">
          <div>
            <p className="text-xs text-muted">Net pay</p>
            <p className="num text-2xl font-semibold text-brand-700">{formatINR(s.net, true)}</p>
          </div>
          <p className="max-w-md text-right text-xs phone:text-left italic text-text/80">{amountInWords(s.net)}</p>
        </section>

        <p className="mt-6 text-center text-[11px] text-muted">This is a computer-generated payslip and needs no signature.</p>
      </article>
    </div>
  );
}

function Detail({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex justify-between gap-3">
      <span className="text-muted">{label}</span>
      <span className="text-right">{children}</span>
    </div>
  );
}
