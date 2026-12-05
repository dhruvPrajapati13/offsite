"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Building2, CheckCircle2, ClipboardList, Download, Pin, PinOff, Plus, Search, ThumbsUp } from "lucide-react";
import {
  PROJECT_CATEGORIES,
  PROJECT_CATEGORY_LABELS,
  PROJECT_STAGES,
  PROJECT_STAGE_LABELS,
  PROJECT_STATUS_LABELS,
  type ProjectListItem,
  type ProjectStatus,
} from "@offsite/shared";
import { downloadFile } from "@/lib/api";
import { useCompanyId, usePermission } from "@/lib/company";
import { formatDate, formatINRShort } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/form";
import { ConfirmDialog } from "@/components/ui/overlay";
import { Avatar, Badge, Card, EmptyState, ErrorState, PageHeader, ProgressBar, RowMenu, Spinner } from "@/components/ui/misc";
import { RequirePermission } from "@/components/common/guard";
import { ProjectFormDrawer } from "@/features/projects/project-form";
import { statusTone } from "@/features/projects/status";
import { projectActions, toQuery, useProjectMutation, useProjects, useProjectSummary, type ProjectFilters } from "@/features/projects/api";


export default function ProjectsPage() {
  return (
    <RequirePermission module="project">
      <Projects />
    </RequirePermission>
  );
}

function Projects() {
  const companyId = useCompanyId();
  const router = useRouter();
  const canCreate = usePermission("project", "create");
  const canEdit = usePermission("project", "edit");
  const canDelete = usePermission("project", "delete");

  const [searchInput, setSearchInput] = useState("");
  const [filters, setFilters] = useState<ProjectFilters>({ status: "", stage: "", category: "", page: 1 });
  const [creating, setCreating] = useState(false);
  const [toDelete, setToDelete] = useState<ProjectListItem | null>(null);

  // Debounce search typing.
  useEffect(() => {
    const t = setTimeout(() => setFilters((f) => ({ ...f, search: searchInput.trim() || undefined, page: 1 })), 300);
    return () => clearTimeout(t);
  }, [searchInput]);

  const projects = useProjects(filters);
  const summary = useProjectSummary();
  const pin = useProjectMutation(projectActions.pin);
  const setStatus = useProjectMutation(projectActions.setStatus);
  const remove = useProjectMutation(projectActions.remove);

  const setFilter = (k: keyof ProjectFilters, v: string) => setFilters((f) => ({ ...f, [k]: v, page: 1 }));
  const open = (p: ProjectListItem) => router.push(`/c/${companyId}/p/${p.id}/dashboard`);
  const changeStatus = (p: ProjectListItem, status: ProjectStatus) =>
    setStatus.mutate(
      { id: p.id, status },
      { onSuccess: () => toast.success(`${p.name} marked ${PROJECT_STATUS_LABELS[status].toLowerCase()}`), onError: (e) => toast.error(e.message) },
    );

  const total = projects.data?.total ?? 0;
  const pageSize = projects.data?.pageSize ?? 50;
  const page = filters.page ?? 1;

  return (
    <div>
      <PageHeader
        title="Projects"
        description="All sites your company is running"
        actions={
          <>
            <Button
              variant="secondary"
              onClick={() =>
                downloadFile(`/companies/${companyId}/projects/export?${toQuery(filters)}`, "projects.xlsx").catch((e) =>
                  toast.error(e.message),
                )
              }
            >
              <Download className="h-4 w-4" /> Export
            </Button>
            {canCreate && (
              <Button onClick={() => setCreating(true)}>
                <Plus className="h-4 w-4" /> New project
              </Button>
            )}
          </>
        }
      />

      <div className="mb-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Kpi label="Approvals pending" value={summary.data?.pendingApprovals} icon={<ThumbsUp className="h-4 w-4" />} hint="Drawing versions waiting for your review" />
        <Kpi label="My open to-dos" value={summary.data?.pendingTodos} icon={<ClipboardList className="h-4 w-4" />} hint="Open to-dos assigned to you across projects" />
        <Kpi label="Active projects" value={summary.data?.activeProjects} icon={<Building2 className="h-4 w-4" />} />
        <Kpi
          label="On hold / completed"
          value={summary.data ? `${summary.data.onHoldProjects} / ${summary.data.completedProjects}` : undefined}
          icon={<CheckCircle2 className="h-4 w-4" />}
        />
      </div>

      <Card>
        <div className="flex flex-wrap items-center gap-2 border-b border-line p-3">
          <div className="relative min-w-56 flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" aria-hidden />
            <Input
              aria-label="Search projects"
              placeholder="Search by name, code, city or client"
              className="pl-9"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
            />
          </div>
          <Select aria-label="Status" className="w-48" value={filters.status} onChange={(e) => setFilter("status", e.target.value)}>
            <option value="">All except archived</option>
            {(Object.keys(PROJECT_STATUS_LABELS) as ProjectStatus[]).map((s) => (
              <option key={s} value={s}>
                {PROJECT_STATUS_LABELS[s]}
              </option>
            ))}
          </Select>
          <Select aria-label="Stage" className="w-36" value={filters.stage} onChange={(e) => setFilter("stage", e.target.value)}>
            <option value="">Any stage</option>
            {PROJECT_STAGES.map((s) => (
              <option key={s} value={s}>
                {PROJECT_STAGE_LABELS[s]}
              </option>
            ))}
          </Select>
          <Select aria-label="Category" className="w-40" value={filters.category} onChange={(e) => setFilter("category", e.target.value)}>
            <option value="">Any category</option>
            {PROJECT_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {PROJECT_CATEGORY_LABELS[c]}
              </option>
            ))}
          </Select>
        </div>

        {projects.isLoading ? (
          <Spinner label="Loading projects" />
        ) : projects.error ? (
          <ErrorState error={projects.error} onRetry={() => projects.refetch()} />
        ) : !projects.data?.items.length ? (
          <EmptyState
            icon={<Building2 className="h-5 w-5" />}
            title={filters.search || filters.stage || filters.category || filters.status ? "No projects match these filters" : "No projects yet"}
            action={
              canCreate && !filters.search ? (
                <Button onClick={() => setCreating(true)}>
                  <Plus className="h-4 w-4" /> New project
                </Button>
              ) : undefined
            }
          >
            {filters.search || filters.stage || filters.category || filters.status
              ? "Try a different search or clear the filters."
              : "Create your first project to start tracking work on site."}
          </EmptyState>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-line text-left text-xs font-medium text-muted">
                  <th className="px-4 py-2.5 font-medium">Project</th>
                  <th className="px-4 py-2.5 font-medium">Status</th>
                  <th className="px-4 py-2.5 font-medium">Progress</th>
                  <th className="px-4 py-2.5 font-medium text-right">In / Out</th>
                  <th className="px-4 py-2.5 font-medium text-center">To-dos</th>
                  <th className="px-4 py-2.5 font-medium">Schedule</th>
                  <th className="w-20 px-2 py-2.5" />
                </tr>
              </thead>
              <tbody>
                {projects.data.items.map((p) => (
                  <tr
                    key={p.id}
                    onClick={() => open(p)}
                    className="group cursor-pointer border-b border-line last:border-0 hover:bg-surface/70"
                  >
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-3">
                        <Avatar name={p.name} color={p.color} />
                        <div className="min-w-0">
                          <Link
                            href={`/c/${companyId}/p/${p.id}/dashboard`}
                            onClick={(e) => e.stopPropagation()}
                            className="block truncate font-medium text-text hover:text-brand-700"
                          >
                            {p.name}
                          </Link>
                          <p className="truncate text-xs text-muted">
                            {[p.code, p.city].filter(Boolean).join(" · ") || "—"}
                          </p>
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <Badge tone={statusTone[p.status]}>{PROJECT_STATUS_LABELS[p.status]}</Badge>
                    </td>
                    <td className="px-4 py-3">
                      <ProgressBar value={p.progress} />
                    </td>
                    <td className="num px-4 py-3 text-right text-[13px]">
                      <span className="text-emerald-700">{formatINRShort(p.moneyIn)}</span>
                      <span className="text-muted"> / </span>
                      <span className="text-red-700">{formatINRShort(p.moneyOut)}</span>
                    </td>
                    <td className="px-4 py-3 text-center">
                      <span className={cn("num inline-block min-w-7 rounded-md px-1.5 py-0.5 text-xs font-medium", p.openTodos ? "bg-amber-50 text-amber-700" : "bg-slate-100 text-muted")}>
                        {p.openTodos}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-xs text-muted whitespace-nowrap">
                      {p.startDate || p.endDate ? `${formatDate(p.startDate)} – ${formatDate(p.endDate)}` : "—"}
                    </td>
                    <td className="px-2 py-3">
                      <div className="flex items-center justify-end gap-0.5">
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            pin.mutate({ id: p.id, pinned: p.pinned });
                          }}
                          aria-label={p.pinned ? `Unpin ${p.name}` : `Pin ${p.name}`}
                          title={p.pinned ? "Unpin" : "Pin to top"}
                          className={cn(
                            "rounded-md p-1.5 hover:bg-white",
                            p.pinned ? "text-brand-600" : "text-muted opacity-0 group-hover:opacity-100 focus:opacity-100",
                          )}
                        >
                          {p.pinned ? <Pin className="h-4 w-4 fill-current" /> : <Pin className="h-4 w-4" />}
                        </button>
                        <RowMenu
                          items={[
                            { label: "Open", onClick: () => open(p) },
                            { label: "Edit details", onClick: () => router.push(`/c/${companyId}/p/${p.id}/settings`), hidden: !canEdit },
                            { label: p.pinned ? "Unpin" : "Pin to top", icon: p.pinned ? <PinOff className="h-4 w-4" /> : undefined, onClick: () => pin.mutate({ id: p.id, pinned: p.pinned }) },
                            { label: "Mark ongoing", onClick: () => changeStatus(p, "ongoing"), hidden: !canEdit || p.status === "ongoing" },
                            { label: "Put on hold", onClick: () => changeStatus(p, "on_hold"), hidden: !canEdit || p.status === "on_hold" },
                            { label: "Mark completed", onClick: () => changeStatus(p, "completed"), hidden: !canEdit || p.status === "completed" },
                            { label: "Archive", onClick: () => changeStatus(p, "archived"), hidden: !canEdit || p.status === "archived" },
                            { label: "Delete", danger: true, onClick: () => setToDelete(p), hidden: !canDelete },
                          ]}
                        />
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {total > pageSize && (
          <div className="flex items-center justify-between border-t border-line px-4 py-3 text-sm text-muted">
            <span>
              {(page - 1) * pageSize + 1}–{Math.min(page * pageSize, total)} of {total}
            </span>
            <div className="flex gap-2">
              <Button variant="secondary" size="sm" disabled={page <= 1} onClick={() => setFilters((f) => ({ ...f, page: page - 1 }))}>
                Previous
              </Button>
              <Button variant="secondary" size="sm" disabled={page * pageSize >= total} onClick={() => setFilters((f) => ({ ...f, page: page + 1 }))}>
                Next
              </Button>
            </div>
          </div>
        )}
      </Card>

      <ProjectFormDrawer
        open={creating}
        onClose={() => setCreating(false)}
        onSaved={(p) => router.push(`/c/${companyId}/p/${p.id}/dashboard`)}
      />
      <ConfirmDialog
        open={!!toDelete}
        onClose={() => setToDelete(null)}
        title="Delete project?"
        danger
        confirmLabel="Delete project"
        loading={remove.isPending}
        message={
          <>
            <strong className="text-text">{toDelete?.name}</strong> and its files will be removed for everyone. If you might need it
            later, archive it instead.
          </>
        }
        onConfirm={() =>
          remove.mutate(
            { id: toDelete!.id },
            {
              onSuccess: () => {
                toast.success("Project deleted");
                setToDelete(null);
              },
              onError: (e) => toast.error(e.message),
            },
          )
        }
      />
    </div>
  );
}

function Kpi({ label, value, icon, hint }: { label: string; value: number | string | undefined; icon: React.ReactNode; hint?: string }) {
  return (
    <Card className="flex items-center justify-between px-4 py-3.5">
      <div>
        <p className="text-xs font-medium text-muted" title={hint}>
          {label}
        </p>
        <p className="num mt-1 text-2xl font-semibold tracking-tight">{value ?? "–"}</p>
      </div>
      <span className="rounded-lg bg-brand-50 p-2 text-brand-600">{icon}</span>
    </Card>
  );
}
