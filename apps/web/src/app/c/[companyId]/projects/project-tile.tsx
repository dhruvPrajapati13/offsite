import Link from "next/link";
import { CalendarDays, MapPin } from "lucide-react";
import { PROJECT_CATEGORY_LABELS, PROJECT_STAGE_LABELS, PROJECT_STATUS_LABELS, type ProjectListItem } from "@offsite/shared";
import { formatDate, formatINRShort } from "@/lib/format";
import { Badge } from "@/components/ui/misc";
import { ProjectIllustration } from "@/features/projects/project-illustration";
import { statusTone } from "@/features/projects/status";
import styles from "./projects.module.css";

export function ProjectTile({ project: p, href, actions, prefetch }: {
  project: ProjectListItem;
  href: string;
  actions: React.ReactNode;
  /** Handlers that start loading the project before the click. */
  prefetch: React.HTMLAttributes<HTMLElement>;
}) {
  const stage = PROJECT_STAGE_LABELS[p.stage as keyof typeof PROJECT_STAGE_LABELS] ?? p.stage;
  const category = PROJECT_CATEGORY_LABELS[p.category as keyof typeof PROJECT_CATEGORY_LABELS] ?? p.category;
  const percent = Math.min(100, Math.max(0, p.progress));
  const location = p.city || p.address;
  return (
    <article className={styles.tile} {...prefetch}>
      <div className={styles.scene}>
        <ProjectIllustration category={p.category} className={styles.model} />
        <Badge tone={statusTone[p.status]} className="absolute top-3 left-3 px-2.5 py-1">
          {PROJECT_STATUS_LABELS[p.status]}
        </Badge>
      </div>
      <div className="absolute top-2 right-2 z-10 rounded-xl bg-white/90 shadow-xs">{actions}</div>
      <div className="flex flex-1 flex-col p-5">
        <div className="flex items-center gap-2 text-xs font-medium text-muted">
          <span className="truncate">{category}</span>
          {p.code && <span className="ml-auto truncate font-mono text-[11px]">{p.code}</span>}
        </div>
        <h2 className="mt-1.5 text-lg leading-6 font-semibold tracking-tight">
          <Link href={href} title={p.name} className={styles.open}>
            <span className="line-clamp-2 wrap-anywhere">{p.name}</span>
          </Link>
        </h2>
        {location && (
          <p className="mt-1.5 flex items-center gap-1 text-[13px] text-muted">
            <MapPin size={14} className="shrink-0" aria-hidden />
            <span className="truncate">{location}</span>
          </p>
        )}
        <div className="mt-auto pt-5">
          <div className="flex justify-between gap-2 text-[13px] font-medium">
            <span className="truncate text-text-2">{stage || "Progress"}</span>
            <span className="num">{Number(percent.toFixed(1))}%</span>
          </div>
          <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-ink-100" role="progressbar" aria-label="Project progress" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100}>
            <div className={styles.fill} data-status={p.status} style={{ width: `${percent}%` }} />
          </div>
          <p className="mt-4 flex items-center gap-2 text-xs text-muted">
            <CalendarDays size={14} aria-hidden />
            {p.startDate && p.endDate ? `${formatDate(p.startDate)} – ${formatDate(p.endDate)}` :
              p.endDate ? `Ends ${formatDate(p.endDate)}` : p.startDate ? `Starts ${formatDate(p.startDate)}` : "Dates not set"}
          </p>
        </div>
      </div>
      {(p.moneyIn !== null || p.moneyOut !== null) && (
        <dl className="grid grid-cols-2 divide-x divide-line border-t border-line px-5 py-3.5 text-xs text-muted">
          <div>
            <dt>Money in</dt>
            <dd className="num mt-1 text-sm font-semibold text-money-in">{formatINRShort(p.moneyIn)}</dd>
          </div>
          <div className="pl-4">
            <dt>Money out</dt>
            <dd className="num mt-1 text-sm font-semibold text-text">{formatINRShort(p.moneyOut)}</dd>
          </div>
        </dl>
      )}
    </article>
  );
}
