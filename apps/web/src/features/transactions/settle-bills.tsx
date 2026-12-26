"use client";

import { formatDate, formatINR } from "@/lib/format";
import { Badge } from "@/components/ui/misc";
import type { OpenBill } from "./api";

export interface Allocation {
  lines: { bill: OpenBill; amount: number }[];
  settled: number;
  /** Paid above what the picked bills owe: stays with the party as an advance. */
  advance: number;
}

/** Splits the amount paid over the picked bills, oldest first. */
export function allocate(bills: OpenBill[], picked: string[], amount: number): Allocation {
  let left = Math.round(amount * 100) / 100;
  const lines = bills.map((bill) => {
    if (!picked.includes(bill.id) || left <= 0) return { bill, amount: 0 };
    const a = Math.min(left, bill.balanceDue);
    left = Math.round((left - a) * 100) / 100;
    return { bill, amount: a };
  });
  const settled = Math.round(lines.reduce((s, l) => s + l.amount, 0) * 100) / 100;
  return { lines, settled, advance: Math.max(0, Math.round((amount - settled) * 100) / 100) };
}

/** "Settle bills": the party's open purchase bills, each with what this payment puts against it. */
export function SettleBills({
  loading,
  invoices,
  note,
  allocation,
  selected,
  error,
  title,
  onToggle,
}: {
  loading: boolean;
  /** Sales invoices a receipt settles, rather than purchase bills. */
  invoices: boolean;
  /** A note: one bill, for the note's whole total. */
  note: boolean;
  allocation: Allocation;
  selected: string[];
  error?: string;
  /** Heading, when a form shows two of these. */
  title?: string;
  onToggle: (billId: string) => void;
}) {
  return (
    <section className="space-y-2 border-t border-line pt-5">
      <div>
        <h3 className="text-[13px] font-medium">{title ?? (note ? (invoices ? "Invoice it corrects" : "Bill it corrects") : invoices ? "Settle invoices" : "Settle bills")}</h3>
        <p className="text-xs text-muted">{note ? "Pick one, and the note lowers what is due on it. Leave it empty to keep the note on the party’s account." : invoices ? "Pick the invoices this receipt is for. The amount goes to the oldest invoice first." : "Pick the party’s outstanding bills this payment settles. The amount goes to the oldest bill first."}</p>
      </div>
      {loading ? (
        <p className="text-xs text-muted">Loading bills…</p>
      ) : !allocation.lines.length ? (
        <p className="rounded-lg bg-surface px-3 py-2 text-xs text-muted">{note ? `No open ${invoices ? "invoices" : "bills"} for this party. The note is kept on their account.` : "No outstanding bills for this party. The payment is kept as an advance."}</p>
      ) : (
        <ul className="divide-y divide-line rounded-lg border border-line">
          {allocation.lines.map(({ bill, amount }) => {
            const checked = selected.includes(bill.id);
            return (
              <li key={bill.id}>
                <label className="flex cursor-pointer items-start gap-3 px-3 py-2.5 hover:bg-surface/70">
                  <input type="checkbox" className="mt-1 accent-brand-600" checked={checked} onChange={() => onToggle(bill.id)} />
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-1.5 text-sm">
                      {invoices ? (bill.isMaterial ? "Material sale" : "Sales invoice") : bill.isMaterial ? "Material purchase" : "Purchase bill"}
                      {bill.reference && <span className="text-muted">#{bill.reference}</span>}
                      {bill.approvalStatus === "pending" && <Badge tone="amber">Pending approval</Badge>}
                      {bill.requested > 0 && <Badge tone="blue">{formatINR(bill.requested, true)} requested</Badge>}
                    </span>
                    <span className="block text-xs text-muted">
                      {formatDate(bill.date)}
                      {bill.project ? ` · ${bill.project.name}` : ""} · {invoices ? "Total" : "Bill"} {formatINR(bill.total, true)}
                    </span>
                  </span>
                  <span className="text-right text-sm">
                    {checked && amount > 0 ? (
                      <>
                        <span className="num block text-xs text-muted line-through">{formatINR(bill.balanceDue, true)}</span>
                        <span className="num block font-medium">{formatINR(Math.round((bill.balanceDue - amount) * 100) / 100, true)}</span>
                        <span className="block text-xs text-muted">due after this {note ? "note" : "payment"}</span>
                        <span className="num block text-xs font-medium text-brand-700">{formatINR(amount, true)} settled</span>
                      </>
                    ) : (
                      <>
                        <span className="num block">{formatINR(bill.balanceDue, true)}</span>
                        <span className="block text-xs text-muted">due</span>
                      </>
                    )}
                  </span>
                </label>
              </li>
            );
          })}
        </ul>
      )}
      {note && selected.length > 0 && allocation.advance > 0 && <p className="text-xs text-red-600">The note is {formatINR(allocation.advance, true)} more than what is due on this {invoices ? "invoice" : "bill"}.</p>}
      {!note && (allocation.settled > 0 || allocation.advance > 0) && (
        <p className="text-xs text-muted">
          {formatINR(allocation.settled, true)} settles {invoices ? "invoices" : "bills"}
          {allocation.advance > 0 && ` · ${formatINR(allocation.advance, true)} kept as an advance`}
        </p>
      )}
      {error && <p className="text-xs text-red-600">{error}</p>}
    </section>
  );
}
