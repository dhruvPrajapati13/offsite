"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { ArrowLeft, Download, FileText, RefreshCw, Send, Trash2, Wallet } from "lucide-react";
import { PAYMENT_MODES, PAYMENT_MODE_LABELS, round2 } from "@offsite/shared";
import { api, downloadFile } from "@/lib/api";
import { usePermission } from "@/lib/company";
import { formatDate, formatINR } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Field, Input, Select, Textarea } from "@/components/ui/form";
import { ConfirmDialog, Dialog, Drawer } from "@/components/ui/overlay";
import { Badge, Card, ErrorState, Spinner } from "@/components/ui/misc";
import { HistoryPanel } from "@/features/audit/history";
import { ApprovalPanel } from "@/features/approvals/components";
import { localIso, RUN_STATUS, useInvalidatePayroll, usePayrollAccounts, useRun, type PayrollItem, type PayrollRunDetail } from "@/features/payroll/api";

export default function PayrollRunPage() {
  const { companyId, runId } = useParams<{ companyId: string; runId: string }>();
  const router = useRouter();
  const run = useRun(runId);
  const invalidate = useInvalidatePayroll();
  const canEdit = usePermission("payroll", "edit");
  const canDelete = usePermission("payroll", "delete");
  const [busy, setBusy] = useState<string | null>(null);
  const [paying, setPaying] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [detail, setDetail] = useState<PayrollItem | null>(null);
  const base = `/companies/${companyId}/payroll/runs/${runId}`;

  if (run.isLoading) return <Spinner label="Loading payroll run" />;
  if (run.error || !run.data) return <ErrorState error={run.error} onRetry={() => run.refetch()} />;
  const r = run.data;
  const draft = r.status === "draft";

  async function action(name: string, path: string, success: string) {
    setBusy(name);
    try {
      const updated = await api<PayrollRunDetail>(`${base}${path}`, { method: "POST" });
      await invalidate();
      toast.success(name === "submit" && updated.status === "approved" ? "Approved — no approval rule applies, ready to pay" : success);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  const totals = {
    gross: r.items.reduce((s, i) => s + i.gross + i.overtimePay, 0),
    deductions: r.items.reduce((s, i) => s + i.totalDeductions + i.tds, 0),
    advance: r.items.reduce((s, i) => s + i.advanceRecovery, 0),
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Link href={`/c/${companyId}/payroll`} className="mb-1 inline-flex items-center gap-1 text-xs text-muted hover:text-text">
            <ArrowLeft className="h-3.5 w-3.5" /> All runs
          </Link>
          <h2 className="flex items-center gap-2 text-lg font-semibold">
            Payroll · {r.monthLabel} <Badge tone={RUN_STATUS[r.status].tone}>{RUN_STATUS[r.status].label}</Badge>
          </h2>
          <p className="text-xs text-muted">
            {r.people} people
            {r.paidAt ? ` · paid ${formatDate(r.paidAt)}${r.account ? ` from ${r.account.name}` : ""}` : ""}
          </p>
        </div>
        <div className="flex flex-wrap gap-2 phone:w-full phone:*:grow">
          <Button variant="secondary" onClick={() => downloadFile(`${base}/export`, `salary-register-${r.month}.xlsx`)}>
            <Download className="h-4 w-4" /> Salary register
          </Button>
          {draft && canEdit && (
            <>
              <Button variant="secondary" onClick={() => action("recalc", "/recalculate", "Recalculated from the latest attendance")} loading={busy === "recalc"}>
                <RefreshCw className="h-4 w-4" /> Recalculate
              </Button>
              <Button onClick={() => action("submit", "/submit", "Sent for approval")} loading={busy === "submit"}>
                <Send className="h-4 w-4" /> Submit for approval
              </Button>
            </>
          )}
          {r.status === "approved" && canEdit && (
            <Button onClick={() => setPaying(true)}>
              <Wallet className="h-4 w-4" /> Pay salaries
            </Button>
          )}
          {draft && canDelete && (
            <Button variant="outline-danger" onClick={() => setDeleting(true)} aria-label="Delete run">
              <Trash2 className="h-4 w-4" />
            </Button>
          )}
        </div>
      </div>

      <div className="grid gap-3 phone:grid-cols-2 phone:gap-2 sm:grid-cols-2 xl:grid-cols-4">
        <Stat label="Gross pay (with overtime)" value={formatINR(totals.gross)} />
        <Stat label="Deductions and TDS" value={formatINR(round2(totals.deductions))} />
        <Stat label="Advance recovered" value={formatINR(round2(totals.advance))} />
        <Stat label="Net pay" value={formatINR(r.totalNet)} strong />
      </div>

      <div className="space-y-5">
        <Card className="overflow-x-auto">
          <table className="card-table w-full min-w-[860px] text-sm">
            <thead>
              <tr className="border-b border-line text-left text-xs text-muted">
                <th className="px-4 py-2.5 font-medium">Person</th>
                <th className="px-3 py-2.5 text-right font-medium">Payable days</th>
                <th className="px-3 py-2.5 text-right font-medium">Gross</th>
                <th className="px-3 py-2.5 text-right font-medium">Overtime</th>
                <th className="px-3 py-2.5 text-right font-medium">Deductions</th>
                <th className="px-3 py-2.5 text-right font-medium">TDS</th>
                <th className="px-3 py-2.5 text-right font-medium">Advance</th>
                <th className="px-3 py-2.5 text-right font-medium">Adjustment</th>
                <th className="px-4 py-2.5 text-right font-medium">Net pay</th>
                <th className="w-10" />
              </tr>
            </thead>
            <tbody>
              {r.items.map((i) => (
                <ItemRow
                  key={`${i.id}:${i.tds}:${i.adjustment}`}
                  item={i}
                  editable={draft && canEdit}
                  onOpen={() => setDetail(i)}
                  onSave={async (body) => {
                    try {
                      await api(`${base}/items/${i.id}`, { method: "PATCH", body: { ...body, note: i.note } });
                      await invalidate();
                    } catch (e) {
                      toast.error((e as Error).message);
                    }
                  }}
                  payslipHref={r.status === "approved" || r.status === "paid" || canEdit ? `/c/${companyId}/payroll/runs/${runId}/payslip/${i.id}` : null}
                />
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t border-line bg-surface/60 font-medium">
                <td className="px-4 py-2.5" data-cell="title">Total</td>
                <td />
                <td className="num px-3 py-2.5 text-right">{formatINR(round2(r.items.reduce((s, i) => s + i.gross, 0)))}</td>
                <td className="num px-3 py-2.5 text-right">{formatINR(round2(r.items.reduce((s, i) => s + i.overtimePay, 0)))}</td>
                <td className="num px-3 py-2.5 text-right">{formatINR(round2(r.items.reduce((s, i) => s + i.totalDeductions, 0)))}</td>
                <td className="num px-3 py-2.5 text-right">{formatINR(round2(r.items.reduce((s, i) => s + i.tds, 0)))}</td>
                <td className="num px-3 py-2.5 text-right">{formatINR(round2(totals.advance))}</td>
                <td className="num px-3 py-2.5 text-right">{formatINR(round2(r.items.reduce((s, i) => s + i.adjustment, 0)))}</td>
                <td className="num px-4 py-2.5 text-right" data-cell="amount">{formatINR(r.totalNet)}</td>
                <td />
              </tr>
            </tfoot>
          </table>
          {draft && canEdit && (
            <p className="border-t border-line px-4 py-2.5 text-xs text-muted">
              TDS and adjustments save when you leave the box. A positive adjustment adds (bonus, arrears); a negative one deducts.
            </p>
          )}
        </Card>

        {/* Below the table, so every pay column fits on a laptop screen. */}
        <div className="grid gap-4 lg:grid-cols-2">
          <ApprovalPanel docType="payroll_run" docId={r.id} alsoInvalidate={[["payroll", companyId]]} />
          <HistoryPanel recordId={r.id} />
          <Card className="p-4 text-sm">
            <h3 className="font-semibold">How pay is worked out</h3>
            <ul className="mt-2 list-disc space-y-1 pl-4 text-xs text-muted">
              <li>Monthly staff are paid for days present (half days count half), paid leave, week-offs and holidays. Unmarked working days and unpaid leave are unpaid.</li>
              <li>Daily-wage staff are paid for days present and paid leave only.</li>
              <li>The salary template splits gross into earnings and works out PF, ESI and other deductions. Overtime is added on top.</li>
              <li>When paid, salaries are charged to projects by the days each person worked there.</li>
            </ul>
          </Card>
        </div>
      </div>

      <ItemDrawer
        item={detail}
        editable={draft && canEdit}
        onClose={() => setDetail(null)}
        onSaveNote={async (note) => {
          if (!detail) return;
          await api(`${base}/items/${detail.id}`, { method: "PATCH", body: { tds: detail.tds, adjustment: detail.adjustment, note } });
          await invalidate();
          toast.success("Note saved");
        }}
      />
      <PayDialog open={paying} onClose={() => setPaying(false)} run={r} />
      <ConfirmDialog
        open={deleting}
        onClose={() => setDeleting(false)}
        danger
        title="Delete this payroll run?"
        confirmLabel="Delete"
        message={`The draft for ${r.monthLabel} will be removed. You can start it again later.`}
        onConfirm={async () => {
          try {
            await api(base, { method: "DELETE" });
            await invalidate();
            toast.success("Run deleted");
            router.push(`/c/${companyId}/payroll`);
          } catch (e) {
            toast.error((e as Error).message);
          }
        }}
      />
    </div>
  );
}

function Stat({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <Card className="px-4 py-3.5 phone:px-3 phone:py-2.5">
      <p className="text-xs font-medium text-muted">{label}</p>
      <p className={cn("num mt-1 text-xl tracking-tight phone:text-lg", strong ? "font-semibold text-brand-700" : "font-semibold")}>{value}</p>
    </Card>
  );
}

function ItemRow({
  item: i,
  editable,
  onOpen,
  onSave,
  payslipHref,
}: {
  item: PayrollItem;
  editable: boolean;
  onOpen: () => void;
  onSave: (body: { tds: string; adjustment: string }) => Promise<void>;
  payslipHref: string | null;
}) {
  const [tds, setTds] = useState(String(i.tds || ""));
  const [adjustment, setAdjustment] = useState(String(i.adjustment || ""));
  const save = () => {
    if (Number(tds || 0) === i.tds && Number(adjustment || 0) === i.adjustment) return;
    onSave({ tds, adjustment });
  };
  const breakdown = `Present ${i.presentDays}, half days ${i.halfDays}, paid leave ${i.paidLeaveDays}, week-offs ${i.weekOffDays}, holidays ${i.holidayDays}, unpaid leave ${i.unpaidLeaveDays}, absent ${i.absentDays}`;
  return (
    <tr className="border-b border-line last:border-0 hover:bg-surface/50">
      <td className="px-4 py-2.5" data-cell="title">
        <button onClick={onOpen} className="text-left hover:text-brand-700 phone:block phone:w-full">
          <span className="block font-medium">{i.name}</span>
          <span className="block text-xs text-muted">
            {i.designation ? `${i.designation} · ` : ""}
            {i.wageType === "daily" ? `${formatINR(i.rate)}/day` : `${formatINR(i.rate)}/month`}
          </span>
        </button>
      </td>
      <td className="num px-3 py-2.5 text-right" title={breakdown} data-label="Payable days">
        <div>
          {i.payableDays}
          <span className="text-xs text-muted"> / {i.daysInMonth}</span>
          {i.absentDays + i.unpaidLeaveDays > 0 && <span className="block text-[11px] text-red-700">{i.absentDays + i.unpaidLeaveDays} unpaid</span>}
        </div>
      </td>
      <td className="num px-3 py-2.5 text-right">{formatINR(i.gross)}</td>
      <td className="num px-3 py-2.5 text-right text-muted">{i.overtimePay ? formatINR(i.overtimePay) : "—"}</td>
      <td className="num px-3 py-2.5 text-right text-muted">{formatINR(i.totalDeductions)}</td>
      <td className="px-3 py-2 text-right" data-label={editable || i.tds ? "TDS" : undefined}>
        {editable ? (
          <Input aria-label={`TDS for ${i.name}`} inputMode="decimal" className="num h-8 w-24 text-right phone:h-10 phone:w-32" placeholder="0" value={tds} onChange={(e) => setTds(e.target.value)} onBlur={save} />
        ) : (
          <span className="num text-muted">{i.tds ? formatINR(i.tds) : "—"}</span>
        )}
      </td>
      <td className="num px-3 py-2.5 text-right text-muted">{i.advanceRecovery ? formatINR(i.advanceRecovery) : "—"}</td>
      <td className="px-3 py-2 text-right" data-label={editable || i.adjustment ? "Adjustment" : undefined}>
        {editable ? (
          <Input
            aria-label={`Adjustment for ${i.name}`}
            inputMode="decimal"
            className="num h-8 w-24 text-right phone:h-10 phone:w-32"
            placeholder="0"
            value={adjustment}
            onChange={(e) => setAdjustment(e.target.value)}
            onBlur={save}
          />
        ) : (
          <span className={cn("num", i.adjustment < 0 ? "text-red-700" : "text-muted")}>{i.adjustment ? formatINR(i.adjustment) : "—"}</span>
        )}
      </td>
      <td className="num px-4 py-2.5 text-right font-semibold" data-cell="amount">{formatINR(i.net)}</td>
      <td className="pr-3" data-cell="menu">
        {payslipHref && (
          <Link href={payslipHref} className="inline-flex rounded-md p-1.5 text-muted hover:bg-surface hover:text-text phone:p-3" aria-label={`Payslip for ${i.name}`} title="Payslip">
            <FileText className="h-4 w-4" />
          </Link>
        )}
      </td>
    </tr>
  );
}

/** Earnings, deductions and attendance behind one person's pay, with a note. Remounts for each person. */
function ItemDrawer(props: { item: PayrollItem | null; editable: boolean; onClose: () => void; onSaveNote: (note: string) => Promise<void> }) {
  return props.item ? <ItemDetail key={props.item.id} {...props} item={props.item} /> : null;
}

function ItemDetail({ item: i, editable, onClose, onSaveNote }: { item: PayrollItem; editable: boolean; onClose: () => void; onSaveNote: (note: string) => Promise<void> }) {
  const [note, setNote] = useState(i.note ?? "");
  const [saving, setSaving] = useState(false);
  return (
    <Drawer open onClose={onClose} title={i.name} description={`${i.wageType === "daily" ? "Daily wage" : "Monthly salary"} · ${formatINR(i.rate)}`} width="max-w-lg">
      <div className="space-y-5 text-sm">
        <section>
          <h3 className="mb-2 text-xs font-medium text-muted">Attendance</h3>
          <dl className="grid grid-cols-4 gap-2 text-center">
            {[
              ["Present", i.presentDays],
              ["Half days", i.halfDays],
              ["Paid leave", i.paidLeaveDays],
              ["Unpaid leave", i.unpaidLeaveDays],
              ["Absent", i.absentDays],
              ["Week-offs", i.weekOffDays],
              ["Holidays", i.holidayDays],
              ["OT hours", i.overtimeHours],
            ].map(([label, v]) => (
              <div key={label} className="rounded-md bg-surface px-2 py-1.5">
                <dd className="num font-semibold">{v}</dd>
                <dt className="text-[11px] text-muted">{label}</dt>
              </div>
            ))}
          </dl>
          <p className="mt-2 text-xs text-muted">
            Payable {i.payableDays} of {i.daysInMonth} days
          </p>
        </section>
        <Lines title="Earnings" lines={i.earnings} total={i.gross + i.overtimePay} />
        <Lines
          title="Deductions"
          lines={[
            ...i.deductions,
            ...(i.tds ? [{ name: "TDS", amount: i.tds }] : []),
            ...(i.advanceRecovery ? [{ name: "Advance recovery", amount: i.advanceRecovery }] : []),
          ]}
          total={i.totalDeductions + i.tds + i.advanceRecovery}
        />
        {i.adjustment !== 0 && (
          <p className="flex justify-between">
            <span className="text-muted">Adjustment</span>
            <span className="num">{formatINR(i.adjustment)}</span>
          </p>
        )}
        <p className="flex justify-between border-t border-line pt-3 text-base font-semibold">
          <span>Net pay</span>
          <span className="num">{formatINR(i.net)}</span>
        </p>
        {editable ? (
          <div className="space-y-2">
            <Field label="Note">{(p) => <Textarea {...p} rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Diwali bonus included" />}</Field>
            <Button
              size="sm"
              variant="secondary"
              loading={saving}
              onClick={async () => {
                setSaving(true);
                try {
                  await onSaveNote(note);
                } catch (e) {
                  toast.error((e as Error).message);
                } finally {
                  setSaving(false);
                }
              }}
            >
              Save note
            </Button>
          </div>
        ) : (
          i.note && <p className="rounded-md bg-surface px-3 py-2 text-xs">{i.note}</p>
        )}
      </div>
    </Drawer>
  );
}

function Lines({ title, lines, total }: { title: string; lines: { name: string; amount: number }[]; total: number }) {
  return (
    <section>
      <h3 className="mb-2 text-xs font-medium text-muted">{title}</h3>
      <ul className="space-y-1.5">
        {lines.map((l) => (
          <li key={l.name} className="flex justify-between">
            <span>{l.name}</span>
            <span className="num">{formatINR(l.amount, true)}</span>
          </li>
        ))}
        {!lines.length && <li className="text-muted">None</li>}
      </ul>
      <p className="mt-2 flex justify-between border-t border-dashed border-line pt-2 font-medium">
        <span>Total</span>
        <span className="num">{formatINR(round2(total), true)}</span>
      </p>
    </section>
  );
}

function PayDialog({ open, onClose, run }: { open: boolean; onClose: () => void; run: PayrollRunDetail }) {
  const { companyId } = useParams<{ companyId: string }>();
  const accounts = usePayrollAccounts();
  const invalidate = useInvalidatePayroll();
  const [date, setDate] = useState(localIso());
  const [accountId, setAccountId] = useState("");
  const [mode, setMode] = useState<string>("bank_transfer");
  const [saving, setSaving] = useState(false);
  const chosen = accountId || accounts.data?.find((a) => a.type === "bank")?.id || "";

  async function pay() {
    setSaving(true);
    try {
      await api(`/companies/${companyId}/payroll/runs/${run.id}/pay`, { method: "POST", body: { date, accountId: chosen || null, paymentMode: mode } });
      await invalidate();
      toast.success(`Salaries for ${run.monthLabel} paid and posted to Finance`);
      onClose();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={`Pay ${formatINR(run.totalNet)}`}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={pay} loading={saving}>
            Mark as paid
          </Button>
        </>
      }
    >
      <div className="space-y-4 text-text">
        <p className="text-sm text-muted">Salary payments are recorded in Finance and charged to projects by days worked. Everyone gets their payslip.</p>
        <Field label="Paid on" required>
          {(p) => <Input {...p} type="date" value={date} max={localIso()} onChange={(e) => setDate(e.target.value)} />}
        </Field>
        <Field label="Paid from" hint={accounts.data?.length ? undefined : "Add bank and cash accounts in Finance to track balances."}>
          {(p) => (
            <Select {...p} value={chosen} onChange={(e) => setAccountId(e.target.value)}>
              <option value="">No account</option>
              {accounts.data?.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name} ({a.type === "bank" ? "Bank" : "Cash"})
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label="Payment mode">
          {(p) => (
            <Select {...p} value={mode} onChange={(e) => setMode(e.target.value)}>
              {PAYMENT_MODES.map((m) => (
                <option key={m} value={m}>
                  {PAYMENT_MODE_LABELS[m]}
                </option>
              ))}
            </Select>
          )}
        </Field>
      </div>
    </Dialog>
  );
}
