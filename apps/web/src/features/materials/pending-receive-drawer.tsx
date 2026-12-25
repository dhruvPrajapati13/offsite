"use client";

import { useState } from "react";
import { ChevronRight } from "lucide-react";
import { formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Drawer } from "@/components/ui/overlay";
import { EmptyState, ErrorState, Spinner, segItem, segTrack } from "@/components/ui/misc";
import { fmtQty, usePendingReceive, type PendingReceive } from "./api";
import type { ReceiveLine } from "./received-form";

type Tab = "orders" | "transfers" | "requests";

/** "Pending to receive": purchase orders, transfers from other projects, and approved request items not yet ordered. */
export function PendingReceiveDrawer({
  open,
  onClose,
  projectId,
  onReceiveTransfer,
  onReceiveItems,
}: {
  open: boolean;
  onClose: () => void;
  projectId: string;
  onReceiveTransfer: (t: PendingReceive["transfers"][number]) => void;
  onReceiveItems: (lines: ReceiveLine[], partyId?: string) => void;
}) {
  const data = usePendingReceive(projectId, open);
  const [tab, setTab] = useState<Tab | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const transfers = data.data?.transfers ?? [];
  const groups = data.data?.requestItems ?? [];
  const orders = data.data?.orders ?? [];
  const itemCount = groups.reduce((s, g) => s + g.lines.length, 0);
  const active: Tab = tab ?? (orders.length ? "orders" : transfers.length || !itemCount ? "transfers" : "requests");

  const allLines = groups.flatMap((g) => g.lines.map((l) => ({ ...l, vendor: g.vendor })));
  const chosen = allLines.filter((l) => selected.has(l.lineId));
  const toggle = (ids: string[], on: boolean) =>
    setSelected((s) => {
      const n = new Set(s);
      for (const id of ids) {
        if (on) n.add(id);
        else n.delete(id);
      }
      return n;
    });

  return (
    <Drawer
      open={open}
      onClose={onClose}
      title="Pending to receive"
      footer={
        active === "requests" && (
          <Button
            disabled={!chosen.length}
            onClick={() =>
              onReceiveItems(
                chosen.map((l) => ({ material: l.material, quantity: String(l.remaining), requestLine: { lineId: l.lineId, number: l.number, remaining: l.remaining } })),
                chosen.every((l) => l.vendor?.id === chosen[0]?.vendor?.id) ? chosen[0]?.vendor?.id : undefined,
              )
            }
          >
            Next{chosen.length ? ` (${chosen.length})` : ""}
          </Button>
        )
      }
    >
      <div className="space-y-4">
        <div className={cn(segTrack, "grid w-full grid-cols-3")} role="tablist">
          {(
            [
              ["orders", "Purchase orders", orders.length],
              ["transfers", "Transferred", transfers.length],
              ["requests", "Request items", itemCount],
            ] as const
          ).map(([key, label, n]) => (
            <button
              key={key}
              role="tab"
              type="button"
              aria-selected={active === key}
              onClick={() => setTab(key)}
              className={segItem(active === key)}
            >
              {label} <span className="num text-xs font-normal text-muted">{n}</span>
            </button>
          ))}
        </div>

        {data.isLoading ? (
          <Spinner />
        ) : data.error ? (
          <ErrorState error={data.error} onRetry={() => data.refetch()} />
        ) : active === "orders" ? (
          !orders.length ? (
            <EmptyState title="No orders waiting">Approved purchase orders show here until everything on them is received.</EmptyState>
          ) : (
            <ul className="space-y-2">
              {orders.map((o) => (
                <li key={o.id}>
                  <button
                    type="button"
                    onClick={() => onReceiveItems(o.lines.map((l) => ({ material: l.material, quantity: String(l.remaining), specs: l.specs, orderLine: { lineId: l.lineId, number: o.number, remaining: l.remaining } })), o.vendor.id)}
                    className="w-full rounded-lg border border-line p-3 text-left hover:border-brand-300 hover:bg-brand-50/30"
                  >
                    <div className="flex items-center justify-between">
                      <p className="text-sm font-semibold">{o.vendor.name}</p>
                      <ChevronRight className="h-4 w-4 text-muted" />
                    </div>
                    <p className="text-xs text-muted">
                      {o.number} · {formatDate(o.date)}
                      {o.deliveryDate && ` · due ${formatDate(o.deliveryDate)}`}
                    </p>
                    {o.lines.map((l) => (
                      <p key={l.lineId} className="mt-1 flex justify-between gap-3 text-sm">
                        <span>{l.material.name}</span>
                        <span className="text-right">
                          {fmtQty(l.remaining)} {l.material.unit}
                          {l.received > 0 && <span className="block text-xs text-muted">{fmtQty(l.received)} of {fmtQty(l.quantity)} received</span>}
                        </span>
                      </p>
                    ))}
                  </button>
                </li>
              ))}
            </ul>
          )
        ) : active === "transfers" ? (
          !transfers.length ? (
            <EmptyState title="No pending material found">Transfers sent to this project from other sites show here.</EmptyState>
          ) : (
            <ul className="space-y-2">
              {transfers.map((t) => (
                <li key={t.entryId}>
                  <button type="button" onClick={() => onReceiveTransfer(t)} className="w-full rounded-lg border border-line p-3 text-left hover:border-brand-300 hover:bg-brand-50/30">
                    <div className="flex items-center justify-between">
                      <p className="text-sm font-semibold">Transfer from {t.fromProject.name}</p>
                      <ChevronRight className="h-4 w-4 text-muted" />
                    </div>
                    <p className="text-xs text-muted">
                      {t.number} · {formatDate(t.date)}
                      {t.vehicleNo && ` · ${t.vehicleNo}`}
                    </p>
                    {t.lines.map((l) => (
                      <p key={l.material.id} className="mt-1 flex justify-between text-sm">
                        <span>{l.material.name}</span>
                        <span>
                          {fmtQty(l.quantity)} {l.material.unit}
                        </span>
                      </p>
                    ))}
                  </button>
                </li>
              ))}
            </ul>
          )
        ) : !itemCount ? (
          <EmptyState title="Nothing waiting">Approved material requests show here until they are fully received.</EmptyState>
        ) : (
          <div className="space-y-3">
            {groups.map((g) => {
              const ids = g.lines.map((l) => l.lineId);
              const all = ids.every((id) => selected.has(id));
              return (
                <div key={g.vendor?.id ?? "none"} className="rounded-lg border border-line">
                  <label className="flex items-center gap-2 border-b border-line px-3 py-2.5 text-sm font-semibold">
                    <input type="checkbox" className="h-4 w-4 accent-brand-600" checked={all} onChange={() => toggle(ids, !all)} />
                    {g.vendor?.name ?? "Vendor not set"}
                  </label>
                  {g.lines.map((l) => (
                    <label key={l.lineId} className="flex items-center gap-2 px-3 py-2 text-sm hover:bg-surface/60">
                      <input type="checkbox" className="h-4 w-4 accent-brand-600" checked={selected.has(l.lineId)} onChange={() => toggle([l.lineId], !selected.has(l.lineId))} />
                      <span className="flex-1">
                        {l.material.name}
                        <span className="block text-xs text-muted">
                          {l.number}
                          {l.received > 0 && ` · ${fmtQty(l.received)} of ${fmtQty(l.quantity)} received`}
                        </span>
                      </span>
                      <span>
                        {fmtQty(l.remaining)} {l.material.unit}
                      </span>
                    </label>
                  ))}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </Drawer>
  );
}
