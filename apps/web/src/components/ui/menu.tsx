"use client";

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { useIsPhone } from "@/lib/use-is-phone";
import { Sheet } from "./overlay";

interface TriggerProps {
  onClick: (e: { stopPropagation: () => void }) => void;
  "aria-haspopup": "menu";
  "aria-expanded": boolean;
}

/** A button's menu: a dropdown beside it, or a panel from the bottom of the screen on phones. */
export function Menu({
  title,
  trigger,
  className,
  children,
}: {
  /** Names the menu, and heads the panel on phones. */
  title: string;
  trigger: (props: TriggerProps) => ReactNode;
  /** The dropdown's size and padding. */
  className?: string;
  children: (close: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const phone = useIsPhone();
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!open || phone || !el) return;
    const resize = () => el.style.setProperty("--menu-space", Math.max(180, window.innerHeight - el.getBoundingClientRect().bottom - 16) + "px");
    resize();
    window.addEventListener("resize", resize);
    return () => window.removeEventListener("resize", resize);
  }, [open, phone]);
  useEffect(() => {
    // On phones the sheet closes itself.
    if (!open || phone) return;
    const close = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", onKey);
    };
  }, [open, phone]);

  const close = () => setOpen(false);
  return (
    <div ref={ref} className="relative">
      {trigger({
        onClick: (e) => {
          e.stopPropagation();
          setOpen((o) => !o);
        },
        "aria-haspopup": "menu",
        "aria-expanded": open,
      })}
      {phone ? (
        <Sheet open={open} onClose={close} title={title}>
          <div role="menu" aria-label={title}>
            {children(close)}
          </div>
        </Sheet>
      ) : (
        open && (
          <div role="menu" aria-label={title} className={cn("menu-enter absolute right-0 z-30 mt-1 rounded-xl border border-line bg-white shadow-pop", className)}>
            {children(close)}
          </div>
        )
      )}
    </div>
  );
}
