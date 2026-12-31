"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { SlidersHorizontal } from "lucide-react";
import { cn } from "@/lib/utils";
import { useIsPhone } from "@/lib/use-is-phone";
import { Button } from "./button";
import { Sheet } from "./overlay";

/**
 * The filters of a list, behind one Filters button that says how many are on. They open in a panel under the button, or
 * from the bottom of the screen on phones. The search box, if there is one, stays in view.
 */
export function FilterBar({
  search,
  count,
  onClear,
  compact,
  className,
  children,
}: {
  search?: ReactNode;
  /** How many filters are on, without the search. */
  count: number;
  onClear?: () => void;
  /** Only the icon on phones, for a row that holds other controls too. */
  compact?: boolean;
  className?: string;
  /** <FilterField>s. Loaded when the panel opens. */
  children: ReactNode;
}) {
  const phone = useIsPhone();
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const pressedInside = useRef(false);

  const close = useCallback(() => {
    setOpen(false);
    button.current?.focus({ preventScroll: true });
  }, []);

  useEffect(() => {
    // On phones the sheet closes itself.
    if (!open || phone) return;
    // Forget the press that opened it.
    pressedInside.current = false;
    const onPress = () => {
      if (!pressedInside.current) setOpen(false);
      pressedInside.current = false;
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    document.addEventListener("mousedown", onPress);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onPress);
      document.removeEventListener("keydown", onKey);
    };
  }, [open, phone, close]);

  const fields = <div className="filter-fields">{children}</div>;
  const actions = (
    <>
      {onClear && (
        <Button variant="secondary" onClick={onClear} disabled={!count}>
          Clear
        </Button>
      )}
      <Button onClick={close}>Show results</Button>
    </>
  );

  return (
    <div className={cn("flex items-end gap-2", !compact && "phone:grow phone:*:first:min-w-0 phone:*:first:grow", search && "phone:w-full", className)}>
      {search}
      {/* React also reports presses in a picker's list here, though the list is drawn elsewhere on the page. */}
      <div className="relative shrink-0" onMouseDownCapture={() => (pressedInside.current = true)}>
        <Button
          ref={button}
          variant="secondary"
          onClick={() => setOpen(!open)}
          aria-haspopup="dialog"
          aria-expanded={open}
          className={compact ? "phone:px-3" : "phone:w-full"}
        >
          <SlidersHorizontal className="h-4 w-4" />
          <span className={cn(compact && "phone:sr-only")}>Filters</span>
          {count > 0 && <span className="num rounded-full bg-brand-600 px-1.5 text-xs text-white">{count}</span>}
        </Button>
        {phone ? (
          <Sheet open={open} onClose={close} title="Filters" footer={actions}>
            {fields}
          </Sheet>
        ) : (
          open && <Panel actions={actions}>{fields}</Panel>
        )}
      </div>
    </div>
  );
}

function Panel({ actions, children }: { actions: ReactNode; children: ReactNode }) {
  const place = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    // The place, not the panel: that one is still sliding in. It also leaves a gap below when the page has to scroll.
    const el = place.current!;
    // Under the button, but never past the right edge of the screen.
    const over = el.getBoundingClientRect().right - (document.documentElement.clientWidth - 16);
    if (over > 0) el.style.left = `${-over}px`;
    el.scrollIntoView({ block: "nearest" });
    panel.current!.focus({ preventScroll: true });
  }, []);
  return (
    <div ref={place} className="pointer-events-none absolute top-full left-0 z-30 w-[30rem] pt-1.5 pb-4">
      <div
        ref={panel}
        role="dialog"
        aria-label="Filters"
        tabIndex={-1}
        className="menu-enter pointer-events-auto flex max-h-[calc(100dvh-7rem)] flex-col rounded-xl border border-line bg-white shadow-pop outline-none"
      >
        <div className="min-h-0 overflow-y-auto overscroll-contain p-4">{children}</div>
        <div className="flex shrink-0 justify-end gap-2 border-t border-line px-4 py-3">{actions}</div>
      </div>
    </div>
  );
}

/** One filter with its name. Two share a line; on phones each has its own, apart from short pairs such as From and To. */
export function FilterField({
  label,
  width,
  as: Tag = "label",
  children,
}: {
  label: string;
  /** half: shares its line on phones too. full: has the whole line everywhere. */
  width?: "half" | "full";
  /** div for a SearchSelect, which names itself. */
  as?: "label" | "div";
  children: ReactNode;
}) {
  return (
    <Tag className={cn("block text-xs text-muted", width)}>
      <span className="mb-1 block">{label}</span>
      {children}
    </Tag>
  );
}
