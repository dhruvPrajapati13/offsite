import { PROJECT_CATEGORY_LABELS } from "@offsite/shared";
import { cn } from "@/lib/utils";

// The six positions correspond to the two rows of project-types.webp.
const positions: Record<keyof typeof PROJECT_CATEGORY_LABELS, string> = {
  residential: "0% 0%",
  commercial: "50% 0%",
  industrial: "100% 0%",
  infrastructure: "0% 100%",
  interior: "50% 100%",
  other: "100% 100%",
};

export function ProjectIllustration({ category, className }: { category: string; className?: string }) {
  return (
    <span
      aria-hidden
      className={cn("block aspect-square shrink-0 bg-[url(/project-types.webp)] bg-size-[300%_200%] bg-no-repeat", className)}
      style={{ backgroundPosition: positions[category as keyof typeof positions] ?? positions.other }}
    />
  );
}
