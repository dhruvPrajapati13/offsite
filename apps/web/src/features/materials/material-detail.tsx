"use client";

import { useState } from "react";
import { MATERIAL_ENTRY_LABELS } from "@offsite/shared";
import { formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Drawer } from "@/components/ui/overlay";
import { EmptyState, ErrorState, Spinner } from "@/components/ui/misc";
import { fmtQty, useMaterialDetail } from "./api";

type Filter = "all" | "in" | "out";

/** One material on the project: remaining on site, estimated / stock in / stock out, and every entry. */
export function MaterialDetailDrawer({ projectId, materialId, onClose, onOpenEntry }: { projectId: string; materialId: string | null; onClose: () => void; onOpenEntry: (id: string) => void }) {
  const detail = useMaterialDetail(projectId, materialId);
  const [filter, setFilter] = useState<Filter>("all");
  const d = detail.data;
  const entries = (d?.entries ?? []).filter((e) => filter === "all" || (filter === "in" ? e.quantity > 0 : e.quantity < 0));
  return (
    <Drawer
      open={!!materialId}
      onClose={onClose}
      title={d?.material.name.toUpperCase() ?? "Material"}
      description={d ? `Category: ${d.material.category?.name ?? "Uncategorised"}` : undefined}
    >
      {detail.isLoading ? (
        <Spinner />
      ) : detail.error ? (
        <ErrorState error={detail.error} onRetry={() => detail.refetch()} />
      ) : d ? (
        <div className="space-y-5">
          <div className="text-center">
            <p className="text-sm text-muted">Remaining on site</p>
            <p className="text-3xl font-semibold tracking-tight">
              {fmtQty(d.stock)} {d.material.unit}
            </p>
          </div>
          <div className="grid grid-cols-3 divide-x divide-line rounded-xl border border-line py-3 text-center">
            <div>
              <p className="text-xs text-muted">Estimated quantity</p>
              <p className="text-lg font-semibold">{fmtQty(d.estimated)}</p>
            </div>
            <div>
              <p className="text-xs text-muted">Stock in</p>
              <p className="text-lg font-semibold text-emerald-700">{fmtQty(d.stockIn)}</p>
            </div>
            <div>
              <p className="text-xs text-muted">Stock out</p>
              <p className="text-lg font-semibold text-red-700">{fmtQty(d.stockOut)}</p>
            </div>
          </div>
          <div className="grid grid-cols-3 gap-2" role="tablist">
            {(
              [
                ["all", "All entries"],
                ["in", "Stock in"],
                ["out", "Stock out"],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                type="button"
                role="tab"
                aria-selected={filter === k}
                onClick={() => setFilter(k)}
                className={cn("rounded-lg border py-2 text-sm font-medium", filter === k ? "border-ink-900 bg-ink-900 text-white" : "border-line hover:bg-surface")}
              >
                {label}
              </button>
            ))}
          </div>
          <div>
            <div className="flex justify-between border-b border-line pb-2 text-xs font-semibold">
              <span>Material details</span>
              <span>Quantity ({d.material.unit})</span>
            </div>
            {!entries.length ? (
              <EmptyState title="No entries yet" />
            ) : (
              <ul className="divide-y divide-line">
                {entries.map((e) => (
                  <li key={e.lineId}>
                    <button type="button" onClick={() => onOpenEntry(e.id)} className="flex w-full items-start justify-between gap-3 py-3 text-left hover:bg-surface/50">
                      <span>
                        <span className="block text-xs text-muted">
                          {formatDate(e.date)}, {MATERIAL_ENTRY_LABELS[e.type]}
                          {e.number && ` · ${e.number}`}
                        </span>
                        <span className="text-sm font-medium">{e.counterpart ?? MATERIAL_ENTRY_LABELS[e.type]}</span>
                        {e.defectQty > 0 && <span className="block text-xs text-amber-700">{fmtQty(e.defectQty)} defective, not counted</span>}
                      </span>
                      <span className={cn("text-sm font-semibold", e.quantity >= 0 ? "text-emerald-700" : "text-red-700")}>
                        {e.quantity >= 0 ? "+" : "−"}
                        {fmtQty(Math.abs(e.quantity))} {d.material.unit}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      ) : null}
    </Drawer>
  );
}
