"use client";

import { useState } from "react";
import { toast } from "sonner";
import { PAYMENT_MODE_LABELS, TRANSACTION_TYPE_LABELS } from "@offsite/shared";
import { api } from "@/lib/api";
import { useCompanyId } from "@/lib/company";
import { formatDate, formatINR } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/form";
import { Badge, EmptyState, ErrorState, Spinner } from "@/components/ui/misc";
import { Drawer } from "@/components/ui/overlay";
import { toNum, useApiErrors } from "@/features/materials/form-bits";
import { txBase, useInvalidateMoney, useSettlementOptions, type SettlementOptions, type TxScope } from "./api";

const round2 = (n: number) => Math.round(n * 100) / 100;

/** Which of the party's payments and notes settle a bill, and how much of each. Mount it only while open. */
export function SettlementDrawer({ scope, billId, title, onClose }: { scope: TxScope; billId: string; title: string; onClose: () => void }) {
  const q = useSettlementOptions(scope, billId);
  if (q.data) return <Editor key={q.data.bill.version} scope={scope} title={title} options={q.data} onClose={onClose} />;
  return (
    <Drawer open onClose={onClose} title="Settled amount" description={title}>
      {q.error ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : <Spinner label="Loading payments" />}
    </Drawer>
  );
}

function Editor({ scope, title, options, onClose }: { scope: TxScope; title: string; options: SettlementOptions; onClose: () => void }) {
  const companyId = useCompanyId();
  const invalidate = useInvalidateMoney();
  const err = useApiErrors();
  const { bill, payments } = options;
  const [amounts, setAmounts] = useState<Record<string, string>>(() => Object.fromEntries(payments.filter((p) => p.amount > 0).map((p) => [p.id, String(p.amount)])));
  const [saving, setSaving] = useState(false);
  const picked = payments.filter((p) => p.id in amounts);
  const settled = round2(picked.reduce((s, p) => s + toNum(amounts[p.id]), 0));
  const due = round2(bill.total - bill.retentionHeld - settled);
  // What is sent: write-offs stay as they are.
  const sent = picked.filter((p) => !p.locked && toNum(amounts[p.id]) > 0);
  const errorFor = (id: string) => {
    const i = sent.findIndex((p) => p.id === id);
    return i < 0 ? undefined : err.get(`settlements.${i}.amount`) ?? err.get(`settlements.${i}.paymentId`);
  };

  function toggle(p: SettlementOptions["payments"][number]) {
    err.clear();
    setAmounts((a) => {
      if (p.id in a) {
        const rest = { ...a };
        delete rest[p.id];
        return rest;
      }
      return { ...a, [p.id]: String(p.whole ? p.total : Math.max(0, Math.min(p.available, due))) };
    });
  }

  async function save() {
    setSaving(true);
    try {
      await api(`${txBase(companyId, scope)}/${bill.id}/settlements`, { method: "PUT", version: bill.version, body: { settlements: sent.map((p) => ({ paymentId: p.id, amount: toNum(amounts[p.id]) })) } });
      await invalidate();
      toast.success("Settled amount updated");
      onClose();
    } catch (e) {
      err.fail(e);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Drawer
      open
      onClose={onClose}
      title="Settled amount"
      description={title}
      width="max-w-2xl"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button onClick={save} loading={saving} disabled={due < 0}>Save</Button>
        </>
      }
    >
      <div className="space-y-5 text-sm">
        <p className="text-muted">Tick the payments and notes that belong to this {bill.type === "purchase" ? "bill" : "invoice"}. No money moves: what you untick goes back to the party’s account as an advance.</p>
        <dl className="grid grid-cols-3 gap-3 rounded-lg bg-surface px-4 py-3 phone:gap-2 phone:px-3 phone:text-[13px]">
          <Figure label="Total">{formatINR(bill.total, true)}</Figure>
          <Figure label="Settled">{formatINR(settled, true)}</Figure>
          <Figure label={due < 0 ? "Over by" : "Balance due"} tone={due < 0 ? "text-red-700" : due > 0 ? "text-amber-700" : "text-emerald-700"}>{formatINR(Math.abs(due), true)}</Figure>
        </dl>
        {bill.retentionHeld > 0 && <p className="text-xs text-muted">{formatINR(bill.retentionHeld, true)} of retention is held back and can’t be settled until it is released.</p>}
        {!payments.length ? (
          <EmptyState title="No payments or notes to use">Record a payment to this party first, or a note that corrects the bill.</EmptyState>
        ) : (
          <ul className="divide-y divide-line rounded-lg border border-line">
            {payments.map((p) => {
              const on = p.id in amounts;
              const label = `${TRANSACTION_TYPE_LABELS[p.type]} ${p.number ?? p.reference ?? ""}`.trim();
              return (
                <li key={p.id} className="flex flex-wrap items-center gap-3 px-3 py-2.5">
                  <label className={cn("flex min-w-0 flex-1 items-start gap-3", !p.locked && "cursor-pointer")}>
                    <input type="checkbox" className="mt-1 accent-brand-600" checked={on} disabled={p.locked} onChange={() => toggle(p)} />
                    <span className="min-w-0">
                      <span className="flex flex-wrap items-center gap-1.5">
                        {label}
                        {p.approvalStatus === "pending" && <Badge tone="amber">Pending approval</Badge>}
                      </span>
                      <span className="block text-xs text-muted">
                        {[formatDate(p.date), p.paymentMode && (PAYMENT_MODE_LABELS[p.paymentMode as keyof typeof PAYMENT_MODE_LABELS] ?? p.paymentMode), p.locked ? "Delete it to undo it" : `${formatINR(p.available, true)} of ${formatINR(p.total, true)} is free`].filter(Boolean).join(" · ")}
                      </span>
                    </span>
                  </label>
                  {on && (
                    <span className="w-36 max-sm:w-full max-sm:pl-7">
                      <Input aria-label={`Amount from ${label}`} inputMode="decimal" className="h-9 text-right phone:h-10" value={amounts[p.id]} disabled={p.locked || p.whole} aria-invalid={!!errorFor(p.id) || toNum(amounts[p.id]) > p.available + (p.locked ? p.amount : 0)} onChange={(e) => { err.clear(); setAmounts((a) => ({ ...a, [p.id]: e.target.value })); }} />
                      {errorFor(p.id) && <span className="mt-0.5 block text-xs text-red-600">{errorFor(p.id)}</span>}
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        {err.get("settlements") && <p className="text-xs text-red-600">{err.get("settlements")}</p>}
      </div>
    </Drawer>
  );
}

function Figure({ label, tone, children }: { label: string; tone?: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-xs text-muted">{label}</dt>
      <dd className={cn("num font-semibold", tone)}>{children}</dd>
    </div>
  );
}
