"use client";

import Link from "next/link";
import { useParams, usePathname } from "next/navigation";
import { toast } from "sonner";
import { ArrowLeft, MapPin, Pin } from "lucide-react";
import { PROJECT_STATUSES, PROJECT_STATUS_LABELS, type ProjectStatus } from "@offsite/shared";
import { usePermission } from "@/lib/company";
import { cn } from "@/lib/utils";
import { Select } from "@/components/ui/form";
import { Avatar, Badge, ErrorState, Spinner } from "@/components/ui/misc";
import { RequirePermission } from "@/components/common/guard";
import { projectActions, useProject, useProjectMutation } from "@/features/projects/api";
import { statusTone } from "@/features/projects/status";
import { PROJECT_TABS } from "@/features/projects/tabs";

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
  const canEdit = usePermission("project", "edit");
  const setStatus = useProjectMutation(projectActions.setStatus);
  const pin = useProjectMutation(projectActions.pin);

  if (project.isLoading) return <Spinner label="Loading project" />;
  if (project.error || !project.data) return <ErrorState error={project.error} onRetry={() => project.refetch()} />;
  const p = project.data;
  const base = `/c/${companyId}/p/${projectId}`;

  return (
    <div className="-mx-4 -mt-6 lg:-mx-8">
      <div className="border-b border-line bg-white px-4 pt-4 lg:px-8">
        <Link href={`/c/${companyId}/projects`} className="mb-3 inline-flex items-center gap-1 text-xs text-muted hover:text-text">
          <ArrowLeft className="h-3.5 w-3.5" /> All projects
        </Link>
        <div className="flex flex-wrap items-center gap-3">
          <Avatar name={p.name} color={p.color} size="lg" />
          <div className="min-w-0 flex-1">
            <h1 className="truncate text-lg font-semibold tracking-tight">{p.name}</h1>
            <p className="flex items-center gap-1 text-xs text-muted">
              {p.code && <span className="mr-2 font-medium text-text/70">{p.code}</span>}
              {(p.city || p.address) && (
                <>
                  <MapPin className="h-3.5 w-3.5" aria-hidden /> {p.city || p.address}
                </>
              )}
            </p>
          </div>
          <button
            onClick={() => pin.mutate({ id: p.id, pinned: p.pinned })}
            className={cn("rounded-md p-2 hover:bg-surface", p.pinned ? "text-brand-600" : "text-muted")}
            aria-label={p.pinned ? "Unpin project" : "Pin project"}
            title={p.pinned ? "Unpin" : "Pin to top of the list"}
          >
            <Pin className={cn("h-4 w-4", p.pinned && "fill-current")} />
          </button>
          {canEdit ? (
            <Select
              aria-label="Project status"
              className="w-36"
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
        <nav className="-mb-px mt-4 flex gap-1 overflow-x-auto" aria-label="Project sections">
          {PROJECT_TABS.map((t) => {
            const href = `${base}/${t.slug}`;
            const active = pathname === href || pathname.startsWith(`${href}/`);
            return (
              <Link
                key={t.slug}
                href={href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "whitespace-nowrap border-b-2 px-3 pb-2.5 pt-1 text-sm transition-colors",
                  active ? "border-brand-600 font-medium text-brand-700" : "border-transparent text-muted hover:text-text",
                )}
              >
                {t.label}
              </Link>
            );
          })}
        </nav>
      </div>
      <div className="px-4 py-6 lg:px-8">{children}</div>
    </div>
  );
}
