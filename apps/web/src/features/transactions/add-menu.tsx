"use client";

import { useEffect, useRef, useState } from "react";
import { ChevronDown, Plus } from "lucide-react";
import { usePermission } from "@/lib/company";
import { Button } from "@/components/ui/button";
import { moneyModule, type TxScope } from "./api";
import { ENTRY_GROUPS, PROJECT_ONLY, type EntryKind } from "./entry-kinds";

/** "+ Transaction": everything this person may enter, in groups. */
export function AddTransactionMenu({ scope, onPick }: { scope: TxScope; onPick: (kind: EntryKind) => void }) {
  const [billWork, seeRates] = [usePermission("subcontracts", "create"), usePermission("finance", "view")];
  const allowed = { projectEdit: usePermission("project", "edit"), moneyEdit: usePermission(moneyModule(scope), "edit"), subcontracts: billWork && seeRates, equipment: usePermission("equipment") };
  const onProjects = usePermission("finance", "create");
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
  const groups = ENTRY_GROUPS.map((g) => ({ ...g, items: g.items.filter((i) => (!i.needs || allowed[i.needs]) && (onProjects || !PROJECT_ONLY.includes(i.kind))) })).filter((g) => g.items.length);
  return (
    <div ref={ref} className="relative">
      <Button onClick={() => setOpen((o) => !o)} aria-haspopup="menu" aria-expanded={open}>
        <Plus className="h-4 w-4" /> Transaction <ChevronDown className="h-3.5 w-3.5" />
      </Button>
      {open && (
        <div role="menu" aria-label="New transaction" className="absolute right-0 z-30 mt-1 max-h-[70vh] w-72 overflow-y-auto rounded-lg border border-line bg-white py-1 shadow-lg">
          {groups.map((g, i) => (
            <div key={g.title} role="group" aria-label={g.title} className={i ? "mt-1 border-t border-line pt-1" : undefined}>
              <p className="px-3 pb-1 pt-1.5 text-xs font-medium text-muted" aria-hidden>
                {g.title}
              </p>
              {g.items.map((item) => (
                <button
                  key={item.kind}
                  role="menuitem"
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    onPick(item.kind);
                  }}
                  className="block w-full px-3 py-2 text-left hover:bg-surface focus-visible:bg-surface focus-visible:outline-none"
                >
                  <span className="block text-sm text-text">{item.label}</span>
                  <span className="block text-xs text-muted">{item.hint}</span>
                </button>
              ))}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
