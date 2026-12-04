import { cn } from "@/lib/utils";

/** Offsite mark: a stacked-slab glyph (floors of a building) in brand teal. */
export function Logo({ inverted, compact, className }: { inverted?: boolean; compact?: boolean; className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-2.5", className)}>
      <svg viewBox="0 0 32 32" className="h-8 w-8 shrink-0" aria-hidden>
        <rect width="32" height="32" rx="8" fill="#0f766e" />
        <rect x="7" y="8" width="18" height="3.5" rx="1" fill="#fff" />
        <rect x="9.5" y="14.25" width="15.5" height="3.5" rx="1" fill="#fff" opacity="0.85" />
        <rect x="7" y="20.5" width="18" height="3.5" rx="1" fill="#fbbf24" />
      </svg>
      {!compact && (
        <span className={cn("text-lg font-semibold tracking-tight", inverted ? "text-white" : "text-text")}>Offsite</span>
      )}
    </span>
  );
}
