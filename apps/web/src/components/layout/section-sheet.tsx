"use client";

import Link from "next/link";
import { useState, type ComponentProps } from "react";
import { ChevronDown, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { Sheet } from "@/components/ui/overlay";

/** The sections of a page on small screens: a button naming the open one, and a grid of all of them. */
export function SectionSheet({
  title,
  sections,
  current,
  href,
  linkProps,
  className,
}: {
  /** "Project", "Finance", … */
  title: string;
  sections: readonly { slug: string; label: string; icon: LucideIcon }[];
  current?: string;
  href: (slug: string) => string;
  linkProps?: (slug: string) => Partial<ComponentProps<typeof Link>>;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const active = sections.find((s) => s.slug === current);
  const Icon = active?.icon;
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-haspopup="dialog"
        aria-label={`${title} section: ${active?.label ?? "choose"}`}
        className={cn(
          "flex h-12 w-full items-center gap-2.5 rounded-xl border border-brand-200 bg-brand-50 px-3.5 text-left text-[15px] font-semibold text-brand-700",
          className,
        )}
      >
        {Icon && <Icon size={18} aria-hidden />}
        <span className="min-w-0 flex-1 truncate">{active?.label ?? "Choose section"}</span>
        <ChevronDown size={18} aria-hidden />
      </button>
      <Sheet open={open} onClose={() => setOpen(false)} title={`${title} sections`}>
        <nav aria-label={`${title} sections`} className="grid grid-cols-3 gap-2 sm:grid-cols-4">
          {sections.map(({ slug, label, icon: SectionIcon }) => (
            <Link
              key={slug}
              href={href(slug)}
              onClick={() => setOpen(false)}
              aria-current={slug === current ? "page" : undefined}
              {...linkProps?.(slug)}
              className="flex min-h-20 flex-col items-center justify-center gap-2 rounded-xl border border-line px-1 py-3 text-center text-[13px] leading-tight font-medium text-text-2 active:bg-ink-50 aria-[current=page]:border-brand-300 aria-[current=page]:bg-brand-50"
            >
              <SectionIcon size={22} strokeWidth={1.75} aria-hidden />
              {label}
            </Link>
          ))}
        </nav>
      </Sheet>
    </>
  );
}
