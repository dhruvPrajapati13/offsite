"use client";

import { FileText } from "lucide-react";
import { formatDate } from "@/lib/format";
import { AttachmentList } from "@/features/site/attachments";
import type { ReceiptDoc } from "./api";

/**
 * Delivery challans and photos taken when the material was received (by a supervisor or anyone else), shown where
 * the bill is prepared and on the bill itself, to check quantities and rates against.
 */
export function ReceiptDocuments({ receipts, title = "Challans & photos from receiving" }: { receipts: ReceiptDoc[]; title?: string }) {
  if (!receipts.length) return null;
  const withNothing = receipts.every((r) => !r.deliveryChallan && !r.vehicleNo && !r.eWayBillNo && !r.attachments.length);
  return (
    <section className="space-y-2">
      <h3 className="flex items-center gap-1.5 text-[13px] font-medium">
        <FileText className="h-4 w-4 text-muted" aria-hidden /> {title}
      </h3>
      {withNothing ? (
        <p className="rounded-lg bg-surface px-3 py-2 text-xs text-muted">No challan or photo was added when this material was received.</p>
      ) : (
        <ul className="divide-y divide-line rounded-lg border border-line">
          {receipts.map((r) => {
            const details = [
              r.deliveryChallan && `Challan ${r.deliveryChallan}`,
              r.eWayBillNo && `E-way bill ${r.eWayBillNo}`,
              r.vehicleNo && `Vehicle ${r.vehicleNo}`,
            ].filter(Boolean);
            return (
              <li key={r.id} className="space-y-2 px-3 py-2.5">
                <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 text-sm">
                  <span className="font-medium">
                    {r.grn ? `GRN ${r.grn}` : "Received"} <span className="font-normal text-muted">· {formatDate(r.date)}</span>
                  </span>
                  {r.receivedBy && <span className="text-xs text-muted">Received by {r.receivedBy}</span>}
                </div>
                {details.length > 0 && <p className="text-xs text-text-2">{details.join(" · ")}</p>}
                {r.attachments.length ? (
                  <AttachmentList files={r.attachments} size="sm" />
                ) : (
                  <p className="text-xs text-muted">No photo added</p>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

/** One entry per receipt (GRN), from the received items picked for a bill. */
export function receiptsOf(items: { entryId: string; grn: string | null; date: string; receipt: Omit<ReceiptDoc, "id" | "grn" | "date"> }[]): ReceiptDoc[] {
  const seen = new Map<string, ReceiptDoc>();
  for (const i of items) if (!seen.has(i.entryId)) seen.set(i.entryId, { id: i.entryId, grn: i.grn, date: i.date, ...i.receipt });
  return [...seen.values()];
}
