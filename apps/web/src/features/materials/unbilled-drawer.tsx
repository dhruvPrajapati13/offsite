"use client";

import { useState } from "react";
import { ChevronRight, Paperclip, Search } from "lucide-react";
import { formatDate } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/form";
import { Drawer } from "@/components/ui/overlay";
import { Avatar, EmptyState, Spinner } from "@/components/ui/misc";
import { fmtQty, useUnbilledItems, useUnbilledVendors, type UnbilledItem } from "./api";

/**
 * Received items not yet on a purchase bill. Without a party it starts at the vendor list ("Unbilled material
 * items"); with one it shows that vendor's items to select ("Select material received").
 */
export function UnbilledItemsDrawer({
  open,
  onClose,
  projectId,
  partyId,
  exclude = [],
  onNext,
}: {
  open: boolean;
  onClose: () => void;
  projectId: string;
  partyId?: string;
  exclude?: string[];
  onNext: (partyId: string, items: UnbilledItem[]) => void;
}) {
  return open ? <Inner open={open} onClose={onClose} projectId={projectId} partyId={partyId} exclude={exclude} onNext={onNext} /> : null;
}

function Inner({ open, onClose, projectId, partyId: fixedParty, exclude = [], onNext }: Parameters<typeof UnbilledItemsDrawer>[0]) {
  const [partyId, setPartyId] = useState<string | null>(fixedParty ?? null);
  const [search, setSearch] = useState("");
  const vendors = useUnbilledVendors(projectId, !fixedParty);
  const items = useUnbilledItems(projectId, partyId);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const rows = (items.data ?? []).filter((i) => !exclude.includes(i.lineId));
  const vendor = vendors.data?.find((v) => v.party.id === partyId)?.party;
  const all = rows.length > 0 && rows.every((r) => selected.has(r.lineId));

  if (!partyId) {
    const list = (vendors.data ?? []).filter((v) => v.party.name.toLowerCase().includes(search.trim().toLowerCase()));
    return (
      <Drawer open={open} onClose={onClose} title="Unbilled material items" description="Material received from vendors and not billed yet.">
        <div className="space-y-3">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-muted" aria-hidden />
            <Input className="pl-9" placeholder="Search vendor…" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search vendor" />
          </div>
          {vendors.isLoading ? (
            <Spinner />
          ) : !list.length ? (
            <EmptyState title="Everything received is billed" />
          ) : (
            <ul className="divide-y divide-line">
              {list.map((v) => (
                <li key={v.party.id}>
                  <button type="button" onClick={() => setPartyId(v.party.id)} className="flex w-full items-center gap-3 py-3 text-left hover:bg-surface/60">
                    <Avatar name={v.party.name} size="sm" />
                    <span className="flex-1 text-sm font-medium">{v.party.name}</span>
                    <span className="text-xs text-muted">
                      {v.count} item{v.count === 1 ? "" : "s"}
                    </span>
                    <ChevronRight className="h-4 w-4 text-muted" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </Drawer>
    );
  }

  return (
    <Drawer
      open={open}
      onClose={onClose}
      title="Select material received"
      description={vendor?.name}
      footer={
        <>
          <Button variant="secondary" onClick={fixedParty ? onClose : () => setPartyId(null)}>
            {fixedParty ? "Cancel" : "Back"}
          </Button>
          <Button disabled={!selected.size} onClick={() => onNext(partyId, rows.filter((r) => selected.has(r.lineId)))}>
            Next
          </Button>
        </>
      }
    >
      {items.isLoading ? (
        <Spinner />
      ) : !rows.length ? (
        <EmptyState title="No unbilled items from this vendor" />
      ) : (
        <div className="space-y-2">
          <label className="flex items-center justify-between border-b border-line pb-2 text-sm font-medium">
            <span className="flex items-center gap-2">
              <input type="checkbox" className="h-4 w-4 accent-brand-600" checked={all} onChange={() => setSelected(all ? new Set() : new Set(rows.map((r) => r.lineId)))} />
              Select all ({rows.length})
            </span>
            <span className="text-xs text-muted">{selected.size} selected</span>
          </label>
          {rows.map((r) => (
            <label key={r.lineId} className="flex cursor-pointer items-start gap-2 rounded-md px-1 py-2 hover:bg-surface/60">
              <input
                type="checkbox"
                className="mt-1 h-4 w-4 accent-brand-600"
                checked={selected.has(r.lineId)}
                onChange={() =>
                  setSelected((s) => {
                    const n = new Set(s);
                    if (n.has(r.lineId)) n.delete(r.lineId);
                    else n.add(r.lineId);
                    return n;
                  })
                }
              />
              <span className="flex-1">
                <span className="block text-sm font-medium">{r.material.name}</span>
                <span className="text-xs text-muted">
                  {formatDate(r.date)}
                  {r.grn && <span className="ml-1 rounded bg-brand-50 px-1 text-brand-700">GRN {r.grn}</span>}
                  {r.requestNumber && <span className="ml-1 rounded bg-surface px-1">{r.requestNumber}</span>}
                  {r.receipt.deliveryChallan && <span className="ml-1">· Challan {r.receipt.deliveryChallan}</span>}
                  {r.receipt.attachments.length > 0 && (
                    <span className="ml-1 inline-flex items-center gap-0.5" title="Photos added when received">
                      · <Paperclip className="h-3 w-3" aria-hidden /> {r.receipt.attachments.length}
                    </span>
                  )}
                </span>
              </span>
              <span className="text-sm">
                {fmtQty(r.quantity)} {r.material.unit}
              </span>
            </label>
          ))}
        </div>
      )}
    </Drawer>
  );
}
