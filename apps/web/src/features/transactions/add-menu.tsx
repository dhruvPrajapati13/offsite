"use client";

import { useEffect, useRef, useState } from "react";
import { ChevronDown, Plus } from "lucide-react";
import { TRANSACTION_TYPES, TRANSACTION_TYPE_LABELS, type TransactionType } from "@offsite/shared";
import { Button } from "@/components/ui/button";

const HINTS: Record<TransactionType, string> = {
  payment_in: "Money received, e.g. from the client",
  payment_out: "Money paid to a vendor or contractor",
  purchase: "Vendor bill with items and GST",
  expense: "Paid on the spot, at site or office",
  sales_invoice: "Bill raised to the client",
  debit_note: "Lowers a vendor or subcontractor bill",
  credit_note: "Lowers an invoice to the client",
};

export type MaterialEntryKind = "material_purchase" | "material_return";
const MATERIAL_ITEMS: { kind: MaterialEntryKind; label: string; hint: string }[] = [
  { kind: "material_purchase", label: "Material purchase", hint: "Vendor bill for material received or bought" },
  { kind: "material_return", label: "Material return", hint: "Material sent back to the vendor" },
];

/** "+ Add" button opening a menu of transaction types (and, on a project, the material entries). */
export function AddTransactionMenu({ onPick, onPickMaterial }: { onPick: (t: TransactionType) => void; onPickMaterial?: (k: MaterialEntryKind) => void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);
  return (
    <div ref={ref} className="relative">
      <Button onClick={() => setOpen((o) => !o)} aria-haspopup="menu" aria-expanded={open}>
        <Plus className="h-4 w-4" /> Add <ChevronDown className="h-3.5 w-3.5" />
      </Button>
      {open && (
        <div role="menu" className="absolute right-0 z-30 mt-1 max-h-[70vh] w-64 overflow-y-auto rounded-lg border border-line bg-white py-1 shadow-lg">
          {TRANSACTION_TYPES.map((t) => (
            <button
              key={t}
              role="menuitem"
              type="button"
              onClick={() => {
                setOpen(false);
                onPick(t);
              }}
              className="block w-full px-3 py-2 text-left hover:bg-surface"
            >
              <span className="block text-sm text-text">{TRANSACTION_TYPE_LABELS[t]}</span>
              <span className="block text-xs text-muted">{HINTS[t]}</span>
            </button>
          ))}
          {onPickMaterial && (
            <>
              <p className="mt-1 border-t border-line px-3 pb-1 pt-2 text-xs font-medium text-muted">Material</p>
              {MATERIAL_ITEMS.map((m) => (
                <button
                  key={m.kind}
                  role="menuitem"
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    onPickMaterial(m.kind);
                  }}
                  className="block w-full px-3 py-2 text-left hover:bg-surface"
                >
                  <span className="block text-sm text-text">{m.label}</span>
                  <span className="block text-xs text-muted">{m.hint}</span>
                </button>
              ))}
            </>
          )}
        </div>
      )}
    </div>
  );
}
