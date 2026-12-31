"use client";

import { useEffect } from "react";
import Link from "next/link";
import { useParams, usePathname, useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  ArrowLeft, CalendarCheck, ClipboardList, Files, Hammer, Handshake, HardHat, ListTodo, LayoutDashboard,
  MapPin, Package, PencilRuler, Pin, Receipt, Settings, ShoppingCart, Truck,
} from "lucide-react";
import { PROJECT_STATUSES, PROJECT_STATUS_LABELS, type ProjectStatus } from "@offsite/shared";
import { usePermission } from "@/lib/company";
import { cn } from "@/lib/utils";
import { Select } from "@/components/ui/form";
import { Badge, ErrorState } from "@/components/ui/misc";
import { AccessDenied, RequirePermission } from "@/components/common/guard";
import { SectionSheet } from "@/components/layout/section-sheet";
import { projectActions, useProject, useProjectMutation } from "@/features/projects/api";
import { useProjectPrefetch } from "@/features/projects/prefetch";
import { statusTone } from "@/features/projects/status";
import { ProjectIllustration } from "@/features/projects/project-illustration";
import { useProjectTabs } from "@/features/projects/tabs";

const sectionIcons = {
  dashboard: LayoutDashboard,
  design: PencilRuler,
  boq: ClipboardList,
  party: Handshake,
  transaction: Receipt,
  task: HardHat,
  todo: ListTodo,
  attendance: CalendarCheck,
  material: Package,
  "purchase-orders": ShoppingCart,
  subcontracts: Hammer,
  equipment: Truck,
  files: Files,
  settings: Settings,
};

export default function ProjectLayout({ children }: { children: React.ReactNode }) {
  return (
    <RequirePermission module="project">
      <ProjectWorkspace>{children}</ProjectWorkspace>
    </RequirePermission>
  );
}

function ProjectWorkspace({ children }: { children: React.ReactNode }) {
  const { companyId, projectId } = useParams<{ companyId: string; projectId: string }>();
  const pathname = usePathname();
  const project = useProject(projectId);
  const tabs = useProjectTabs();
  const canEdit = usePermission("project", "edit") && tabs.some((t) => t.slug === "settings");
  const setStatus = useProjectMutation(projectActions.setStatus);
  const pin = useProjectMutation(projectActions.pin);

  const prefetch = useProjectPrefetch();

  const router = useRouter();
  const base = `/c/${companyId}/p/${projectId}`;
  const section = pathname.slice(base.length + 1).split("/")[0];
  const allowed = tabs.some((t) => t.slug === section);
  const first = tabs[0]?.slug;
  useEffect(() => {
    if (!allowed && section === "dashboard" && first) router.replace(`${base}/${first}`);
  }, [allowed, first, router, base, section]);

  if (project.error || (!project.data && !project.isLoading)) return <ErrorState error={project.error} onRetry={() => project.refetch()} />;
  // Until the project arrives its header shows grey shapes. The section below starts loading at the same time.
  const p = project.data;
  if (!allowed && section === "dashboard" && first) return null;

  return (
    <div className="-mx-4 -mt-6 phone:-mt-4 lg:-mx-8 lg:-mt-8">
      <div className="@container border-b border-line bg-white px-4 pt-4 phone:relative lg:px-8 lg:pt-6 print:hidden">
        <Link href={`/c/${companyId}/projects`} className="mb-3 inline-flex items-center gap-1 text-xs text-muted hover:text-text phone:-mt-1 phone:mb-2 phone:py-1.5 lg:hidden">
          <ArrowLeft className="h-3.5 w-3.5" /> All projects
        </Link>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-3 phone:gap-x-2">
          <div className="rounded-2xl bg-brand-50 p-1 phone:hidden">
            {p ? <ProjectIllustration category={p.category} className="size-14 mix-blend-multiply brightness-110 sm:size-18" /> : <div className="size-14 sm:size-18" />}
          </div>
          {p ? (
            <>
              <div className="min-w-0 flex-1 basis-44 phone:basis-full">
                <h1 className="text-xl font-semibold tracking-tight wrap-anywhere lg:text-[1.7rem]">{p.name}</h1>
                <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-muted">
                  {p.code && <span className="code-stamp">{p.code}</span>}
                  {(p.city || p.address) && (
                    <span className="inline-flex min-w-0 items-center gap-1 wrap-anywhere">
                      <MapPin className="h-3.5 w-3.5" aria-hidden /> {p.city || p.address}
                    </span>
                  )}
                </p>
              </div>
              {/* On a phone, beside "All projects", so a long name keeps the whole line. */}
              <div className="flex items-center gap-2 phone:absolute phone:top-1.5 phone:right-4 phone:gap-0">
                <button
                  onClick={() => pin.mutate({ id: p.id, pinned: p.pinned })}
                  className={cn("rounded-lg p-2 transition-colors hover:bg-ink-50 phone:p-3", p.pinned ? "text-brand-600" : "text-muted")}
                  aria-label={p.pinned ? "Unpin project" : "Pin project"}
                  title={p.pinned ? "Unpin" : "Pin to top of the list"}
                >
                  <Pin className={cn("h-4 w-4", p.pinned && "fill-current")} />
                </button>
                {canEdit ? (
                  <Select
                    aria-label="Project status"
                    className="w-36 phone:w-32"
                    value={p.status}
                    onChange={(e) =>
                      setStatus.mutate(
                        { id: p.id, status: e.target.value as ProjectStatus },
                        { onSuccess: () => toast.success("Status updated"), onError: (err) => toast.error(err.message) },
                      )
                    }
                  >
                    {PROJECT_STATUSES.map((s) => (
                      <option key={s} value={s}>
                        {PROJECT_STATUS_LABELS[s]}
                      </option>
                    ))}
                  </Select>
                ) : (
                  <Badge tone={statusTone[p.status]}>{PROJECT_STATUS_LABELS[p.status]}</Badge>
                )}
              </div>
            </>
          ) : (
            <HeaderPlaceholder />
          )}
        </div>
        <SectionSheet
          title="Project"
          sections={tabs.map((t) => ({ ...t, icon: sectionIcons[t.slug] }))}
          current={section}
          href={(slug) => `${base}/${slug}`}
          linkProps={(slug) => prefetch(projectId, slug)}
          className="my-4 phone:my-3 @min-[51rem]:hidden"
        />
        <nav className="-mx-2 -mb-px mt-5 hidden gap-1 overflow-x-auto @min-[51rem]:flex" aria-label="Project sections">
          {tabs.map((t) => {
            const href = `${base}/${t.slug}`;
            const active = section === t.slug;
            const Icon = sectionIcons[t.slug];
            return (
              <Link
                key={t.slug}
                href={href}
                aria-current={active ? "page" : undefined}
                {...(active ? undefined : prefetch(projectId, t.slug))}
                className={cn(
                  "flex items-center gap-1.5 whitespace-nowrap border-b-2 px-2 pt-1 pb-3 text-sm transition-colors @min-[76rem]:px-3",
                  active ? "border-brand-600 font-semibold text-brand-700" : "border-transparent text-muted hover:border-line-strong hover:text-text",
                )}
              >
                <Icon size={16} aria-hidden className="hidden @min-[94rem]:block" />
                {t.label}
              </Link>
            );
          })}
        </nav>
      </div>
      <div className="px-4 py-6 phone:py-4 lg:px-8 lg:py-8">{allowed ? children : <AccessDenied />}</div>
    </div>
  );
}

/** Holds the header's place, at the size the project's name and details will take. */
function HeaderPlaceholder() {
  return (
    <div role="status" className="min-w-0 flex-1 basis-44 animate-pulse">
      <span className="sr-only">Loading project…</span>
      <div className="h-7 w-52 max-w-full rounded-md bg-ink-100 lg:h-9" />
      <div className="mt-2 h-4 w-32 rounded-md bg-ink-100" />
    </div>
  );
}
