"use client";

import { useState, type ReactNode } from "react";
import { SlidersHorizontal } from "lucide-react";
import { cn } from "@/lib/utils";
import { useIsPhone } from "@/lib/use-is-phone";
import { Button } from "./button";
import { Sheet } from "./overlay";

/**
 * The filters above a list. On a wide screen they sit in a row; on a phone they wait behind a Filters button that says
 * how many are on, so the list starts near the top. The search box, if there is one, stays in view.
 */
export function FilterBar({
  search,
  count,
  onClear,
  phoneClear,
  className,
  children,
}: {
  search?: ReactNode;
  /** How many filters are on, without the search. */
  count: number;
  /** Shows Clear while a filter is on. */
  onClear?: () => void;
  /** Clear only in the phone's panel. */
  phoneClear?: boolean;
  /** The row on wide screens. */
  className?: string;
  children: ReactNode;
}) {
  const phone = useIsPhone();
  const [open, setOpen] = useState(false);

  if (!phone) {
    return (
      <div className={cn("flex flex-wrap items-end gap-2", className)}>
        {search}
        {children}
        {onClear && !phoneClear && count > 0 && (
          <Button variant="ghost" onClick={onClear}>
            Clear
          </Button>
        )}
      </div>
    );
  }
  return (
    <div className={cn("flex grow items-center gap-2", search && "w-full")}>
      {search && <div className="min-w-0 flex-1 *:w-full">{search}</div>}
      <Button variant="secondary" onClick={() => setOpen(true)} aria-haspopup="dialog" className={cn(!search && "grow")}>
        <SlidersHorizontal className="h-4 w-4" /> Filters
        {count > 0 && <span className="num rounded-full bg-brand-600 px-1.5 text-xs text-white">{count}</span>}
      </Button>
      <Sheet
        open={open}
        onClose={() => setOpen(false)}
        title="Filters"
        footer={
          <>
            {onClear && (
              <Button variant="secondary" onClick={onClear} disabled={!count}>
                Clear
              </Button>
            )}
            <Button onClick={() => setOpen(false)}>Show results</Button>
          </>
        }
      >
        <div className="filter-fields">{children}</div>
      </Sheet>
    </div>
  );
}
