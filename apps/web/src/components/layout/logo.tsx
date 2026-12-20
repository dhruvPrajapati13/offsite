import { cn } from "@/lib/utils";

/** Three floor plates seen from the corner of a building. */
export function Logo({ inverted, compact, className }: { inverted?: boolean; compact?: boolean; className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-2.5 text-[22px] font-bold tracking-[-0.045em]", inverted ? "text-white" : "text-ink-950", className)}>
      <svg viewBox="0 0 36 36" className="size-[1.4em] shrink-0" aria-hidden>
        <path d="M18 1 35 9.5 18 18 1 9.5Z" className={inverted ? "fill-white" : "fill-brand-600"} />
        <path d="m1 18 5-2.5 12 6 12-6 5 2.5-17 8.5Z" className={inverted ? "fill-ink-200" : "fill-brand-400"} />
        <path d="m1 26.5 5-2.5 12 6 12-6 5 2.5L18 35Z" className={inverted ? "fill-highlight" : "fill-amber-400"} />
      </svg>
      {!compact && "Offsite"}
    </span>
  );
}
