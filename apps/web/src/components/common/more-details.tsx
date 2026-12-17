"use client";

import { useId, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";

/** "More details (optional)": fields most entries don't need, folded away at the end of a form. */
export function MoreDetails({ open, onToggle, summary, children }: { open: boolean; onToggle: () => void; summary?: string; children: ReactNode }) {
  const id = useId();
  return (
    <section>
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        aria-controls={id}
        className="flex w-full items-center justify-between gap-3 rounded-lg py-1.5 text-left text-sm font-medium hover:text-brand-700"
      >
        <span>
          More details (optional)
          {!open && summary && <span className="ml-2 text-xs font-normal text-muted">{summary}</span>}
        </span>
        <ChevronDown className={cn("h-4 w-4 shrink-0 text-muted transition-transform", open && "rotate-180")} aria-hidden />
      </button>
      <div id={id} hidden={!open} className="pt-3">
        {children}
      </div>
    </section>
  );
}
