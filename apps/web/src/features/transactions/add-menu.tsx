"use client";

import { ChevronDown, Plus } from "lucide-react";
import { cn } from "@/lib/utils";
import { useProjectTabs } from "@/features/projects/tabs";
import { usePermission, useSiteStaff } from "@/lib/company";
import { Button } from "@/components/ui/button";
import { Menu } from "@/components/ui/menu";
import { moneyModule, type TxScope } from "./api";
import { ENTRY_GROUPS, PROJECT_ONLY, SITE_GROUPS, type EntryKind } from "./entry-kinds";

/** "+ Transaction": everything this person may enter, in groups. A Supervisor gets a short list. */
export function AddTransactionMenu({ scope, onPick }: { scope: TxScope; onPick: (kind: EntryKind) => void }) {
  const [billWork, seeRates] = [usePermission("subcontracts", "create"), usePermission("finance", "view")];
  const allowed = { projectEdit: usePermission("project", "edit"), moneyEdit: usePermission(moneyModule(scope), "edit"), subcontracts: billWork && seeRates, equipment: usePermission("equipment") };
  const material = useProjectTabs().some((t) => t.slug === "material") || !("projectId" in scope);
  const onProjects = usePermission("finance", "create");
  const groups = (useSiteStaff() ? SITE_GROUPS : ENTRY_GROUPS).map((g) => ({ ...g, items: g.items.filter((i) => (material || !i.kind.startsWith("material_")) && (!i.needs || allowed[i.needs]) && (onProjects || !PROJECT_ONLY.includes(i.kind))) })).filter((g) => g.items.length);
  return (
    <Menu
      title="New transaction"
      className="max-h-(--menu-space) w-80 overflow-y-auto p-4 shadow-lg"
      trigger={(props) => (
        <Button {...props} className="phone:w-full">
          <Plus className="h-4 w-4" /> Transaction <ChevronDown className="h-3.5 w-3.5" />
        </Button>
      )}
    >
      {(close) =>
        groups.map((g, i) => (
          <div key={g.title} role="group" aria-label={g.title} className={cn("grid grid-cols-2 gap-2 phone:[&>button]:min-h-12", i && "mt-3")}>
            <p className="col-span-2 text-sm font-semibold" aria-hidden>
              {g.title}
            </p>
            {g.items.map((item) => (
              <button
                key={item.kind}
                role="menuitem"
                type="button"
                onClick={() => {
                  close();
                  onPick(item.kind);
                }}
                title={item.hint}
                aria-label={item.label}
                className={cn(
                  "rounded-md px-2 py-2 text-[13px] font-medium focus-visible:ring-2 focus-visible:ring-brand-500",
                  g.items.length % 2 && item === g.items.at(-1) && "col-span-2",
                  ["payment_in", "i_received"].includes(item.kind) ? "bg-emerald-50 text-emerald-700 hover:bg-emerald-100"
                    : ["payment_out", "i_paid"].includes(item.kind) ? "bg-red-50 text-red-700 hover:bg-red-100"
                    : "bg-brand-50 text-brand-700 hover:bg-brand-100",
                )}
              >
                + {item.label}
              </button>
            ))}
          </div>
        ))
      }
    </Menu>
  );
}
