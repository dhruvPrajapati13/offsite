import type { ReactNode } from "react";
import { Hammer } from "lucide-react";
import { Card, PageHeader } from "@/components/ui/misc";

/** Placeholder for sections scheduled in later milestones of the development plan. */
export function ComingSoon({
  title,
  description,
  milestone,
  features,
  icon,
  embedded,
}: {
  title: string;
  description?: string;
  milestone: string;
  features: string[];
  icon?: ReactNode;
  embedded?: boolean;
}) {
  return (
    <div>
      {!embedded && <PageHeader title={title} description={description} />}
      <Card className="p-8">
        <div className="flex items-start gap-4">
          <div className="rounded-lg bg-amber-50 p-2.5 text-amber-accent">{icon ?? <Hammer className="h-5 w-5" />}</div>
          <div>
            <p className="text-sm font-semibold text-text">Under construction — planned for {milestone}</p>
            <p className="mt-1 text-sm text-muted">This section will include:</p>
            <ul className="mt-3 grid gap-x-8 gap-y-1.5 text-sm text-text sm:grid-cols-2">
              {features.map((f) => (
                <li key={f} className="flex gap-2">
                  <span className="mt-2 h-1 w-1 shrink-0 rounded-full bg-brand-500" aria-hidden />
                  {f}
                </li>
              ))}
            </ul>
          </div>
        </div>
      </Card>
    </div>
  );
}
