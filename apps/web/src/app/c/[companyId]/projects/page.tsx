"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import {
  ArrowDownLeft, ArrowUpRight, Building2, CheckCircle2, CirclePause, Download, HardHat, LayoutGrid, List,
  Pin, PinOff, Plus, Search, SlidersHorizontal, Stamp, X,
} from "lucide-react";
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
import { ProjectIllustration } from "@/features/projects/project-illustration";
import { ProjectFormDrawer } from "@/features/projects/project-form";
import { useProjectPrefetch } from "@/features/projects/prefetch";
import { statusTone } from "@/features/projects/status";
import { projectActions, toQuery, useProjectMutation, useProjects, useProjectSummary, type ProjectFilters } from "@/features/projects/api";
import { ProjectTile } from "./project-tile";
import styles from "./projects.module.css";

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
  const [view, setView] = useState<"grid" | "list">(() => {
    try {
      return localStorage.getItem("offsite:project-view") === "list" ? "list" : "grid";
    } catch {
      return "grid";
    }
  });
  const [showFilters, setShowFilters] = useState(false);
  const [creating, setCreating] = useState(false);
  const [toDelete, setToDelete] = useState<ProjectListItem | null>(null);

  // Debounce search typing.
  useEffect(() => {
    const t = setTimeout(() => setFilters((f) => ({ ...f, search: searchInput.trim() || undefined, page: 1 })), 300);
    return () => clearTimeout(t);
  }, [searchInput]);

  const projects = useProjects(filters);
  const prefetch = useProjectPrefetch();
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

  const filterCount = [filters.status, filters.stage, filters.category].filter(Boolean).length;
  const filtered = !!filters.search || filterCount > 0;
  const clearFilters = () => {
    setSearchInput("");
    setFilters({ status: "", stage: "", category: "", page: 1 });
  };
  const showMoney = projects.data?.items.some((p) => p.moneyIn !== null || p.moneyOut !== null);
  const total = projects.data?.total ?? 0;
  const pageSize = projects.data?.pageSize ?? 50;
  const page = filters.page ?? 1;

  const actionsFor = (p: ProjectListItem) => (
    <div className="flex items-center justify-end gap-0.5">
      <button
        onClick={(e) => {
          e.stopPropagation();
          pin.mutate({ id: p.id, pinned: p.pinned });
        }}
        aria-label={p.pinned ? `Unpin ${p.name}` : `Pin ${p.name}`}
        title={p.pinned ? "Unpin" : "Pin to top"}
        className={cn(
          "rounded-lg p-2 hover:bg-ink-100",
          p.pinned ? "text-brand-600" : "text-muted",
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
  );

  return (
    <div className={styles.portfolio}>
      <PageHeader
        title="Projects"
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

      <section aria-label="Project summary" className={styles.summary}>
        {([
          { status: "ongoing", label: "Active", count: summary.data?.activeProjects, icon: HardHat, tone: "text-blue-200" },
          { status: "on_hold", label: "On hold", count: summary.data?.onHoldProjects, icon: CirclePause, tone: "text-highlight" },
          { status: "completed", label: "Completed", count: summary.data?.completedProjects, icon: CheckCircle2, tone: "text-emerald-300" },
        ] as const).map(({ status, label, count, icon: Icon, tone }) => (
          <button
            key={status}
            type="button"
            aria-pressed={filters.status === status}
            onClick={() => setFilter("status", filters.status === status ? "" : status)}
          >
            <span><Icon size={17} className={tone} aria-hidden />{label}</span>
            <strong className="num">{count ?? "–"}</strong>
          </button>
        ))}
        <div title="Drawing versions waiting for review">
          <span><Stamp size={17} className="text-highlight" aria-hidden />Pending approvals</span>
          <strong className="num">{summary.data?.pendingApprovals ?? "–"}</strong>
        </div>
      </section>

      <div className="my-5 flex flex-wrap items-center gap-2.5">
        <div className="relative min-w-0 flex-1 @3xl:max-w-96">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" aria-hidden />
          <Input
            aria-label="Search projects"
            placeholder="Search…"
            title="Search by name, code, city or client"
            className="pl-9"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
          />
        </div>
        <Button
          variant="secondary"
          className="ml-auto max-sm:px-3"
          aria-expanded={showFilters}
          aria-controls="project-filters"
          onClick={() => setShowFilters(!showFilters)}
        >
          <SlidersHorizontal size={16} /><span className="sr-only @sm:not-sr-only">Filters</span>{filterCount ? ` (${filterCount})` : ""}
        </Button>
        <div className="flex rounded-[10px] border border-line-strong bg-white p-0.5 shadow-xs" role="group" aria-label="Project view">
          {(["grid", "list"] as const).map((mode) => {
            const Icon = mode === "grid" ? LayoutGrid : List;
            const label = mode === "grid" ? "Grid view" : "List view";
            return (
              <button
                key={mode}
                type="button"
                className="rounded-lg p-2 text-muted transition-colors hover:text-text phone:p-2.5 aria-pressed:bg-brand-50 aria-pressed:text-brand-700"
                aria-label={label}
                title={label}
                aria-pressed={mode === view}
                onClick={() => {
                  setView(mode);
                  try {
                    localStorage.setItem("offsite:project-view", mode);
                  } catch {
                    // In private browsing the choice can still last until navigation.
                  }
                }}
              >
                <Icon size={18} />
              </button>
            );
          })}
        </div>
        <div id="project-filters" className={cn("w-full flex-wrap gap-2.5", showFilters ? "flex" : "hidden")}>
          <Select aria-label="Status" className="min-w-44 flex-1 @4xl:w-48 @4xl:flex-none" value={filters.status} onChange={(e) => setFilter("status", e.target.value)}>
            <option value="">All except archived</option>
            {(Object.keys(PROJECT_STATUS_LABELS) as ProjectStatus[]).map((s) => (
              <option key={s} value={s}>
                {PROJECT_STATUS_LABELS[s]}
              </option>
            ))}
          </Select>
          <Select aria-label="Stage" className="min-w-36 flex-1 @4xl:w-36 @4xl:flex-none" value={filters.stage} onChange={(e) => setFilter("stage", e.target.value)}>
            <option value="">Any stage</option>
            {PROJECT_STAGES.map((s) => (
              <option key={s} value={s}>
                {PROJECT_STAGE_LABELS[s]}
              </option>
            ))}
          </Select>
          <Select aria-label="Category" className="min-w-40 flex-1 @4xl:w-40 @4xl:flex-none" value={filters.category} onChange={(e) => setFilter("category", e.target.value)}>
            <option value="">Any category</option>
            {PROJECT_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {PROJECT_CATEGORY_LABELS[c]}
              </option>
            ))}
          </Select>
        </div>
        {filtered && (
          <div className="flex w-full flex-wrap items-center gap-3 text-sm">
            <span aria-live="polite" className="text-muted">{total} {total === 1 ? "project" : "projects"}</span>
            <button className="inline-flex items-center gap-1 font-medium text-brand-700 hover:underline" onClick={clearFilters}>
              <X size={14} /> Clear filters
            </button>
          </div>
        )}
      </div>
      <div aria-busy={projects.isFetching} className={cn(projects.isPlaceholderData && "opacity-60")}>
        {projects.isLoading ? (
          <Spinner label="Loading projects" />
        ) : projects.error ? (
          <ErrorState error={projects.error} onRetry={() => projects.refetch()} />
        ) : !projects.data?.items.length ? (
          filtered ? (
            <Card>
              <EmptyState
                icon={<Building2 />}
                title="No projects match these filters"
                action={<Button variant="secondary" onClick={clearFilters}>Show all projects</Button>}
              >
                Try a different search or clear the filters.
              </EmptyState>
            </Card>
          ) : (
            <Card className="flex flex-col items-center bg-linear-to-b from-brand-50/60 to-white px-6 py-9 text-center sm:py-14">
              <ProjectIllustration category="other" className="w-40 mix-blend-multiply brightness-110 sm:w-52" />
              <h2 className="mt-3 text-2xl font-semibold tracking-tight">No projects yet</h2>
              <p className="mt-2 max-w-sm text-sm leading-6 text-muted">
                {canCreate ? "Add your first site to track progress, assign tasks and manage costs in one place." : "Projects will appear here when your team gives you access."}
              </p>
              {canCreate && (
                <Button className="mt-5" onClick={() => setCreating(true)}>
                  <Plus size={16} /> New project
                </Button>
              )}
            </Card>
          )
        ) : view === "grid" ? (
          <div className={styles.tiles}>
            {projects.data.items.map((p) => (
              <ProjectTile key={p.id} project={p} href={`/c/${companyId}/p/${p.id}/dashboard`} actions={actionsFor(p)} prefetch={prefetch(p.id, "dashboard")} />
            ))}
          </div>
        ) : (
          <Card>
            <table className={styles.projects} aria-label="Projects">
              <thead>
                <tr className="border-b border-line text-left text-xs font-medium text-muted">
                  <th>Project</th>
                  <th>Status</th>
                  <th>Progress</th>
                  <th hidden={!showMoney} className="text-right">Money in / out</th>
                  <th>Schedule</th>
                  <th aria-label="Actions" />
                </tr>
              </thead>
              <tbody>
                {projects.data.items.map((p) => (
                  <tr
                    key={p.id}
                    onClick={() => open(p)}
                    {...prefetch(p.id, "dashboard")}
                    className="group cursor-pointer border-b border-line transition-colors last:border-0 hover:bg-surface"
                  >
                    <td>
                      <div className="flex items-center gap-3">
                        <Avatar name={p.name} color={p.color} />
                        <div className="min-w-0">
                          <Link
                            href={`/c/${companyId}/p/${p.id}/dashboard`}
                            onClick={(e) => e.stopPropagation()}
                            className="block truncate font-semibold text-text hover:text-brand-700"
                          >
                            {p.name}
                          </Link>
                          <p className="mt-0.5 truncate text-xs text-muted">
                            {[p.code, p.city].filter(Boolean).join(" · ") || "—"}
                          </p>
                        </div>
                      </div>
                    </td>
                    <td>
                      <Badge tone={statusTone[p.status]}>{PROJECT_STATUS_LABELS[p.status]}</Badge>
                    </td>
                    <td>
                      <span className="sr-only">Progress</span>
                      <ProgressBar value={p.progress} />
                    </td>
                    <td hidden={!showMoney} className="num text-right text-[13px] font-medium">
                      <span className="inline-flex items-center gap-1 whitespace-nowrap text-money-in">
                        <ArrowDownLeft size={14} aria-hidden /><span className="sr-only">Money in</span>{formatINRShort(p.moneyIn)}
                      </span>
                      <br />
                      <span className="inline-flex items-center gap-1 whitespace-nowrap text-text-2">
                        <ArrowUpRight size={14} aria-hidden /><span className="sr-only">Money out</span>{formatINRShort(p.moneyOut)}
                      </span>
                    </td>
                    <td className="text-xs leading-5 text-muted">
                      {p.startDate || p.endDate ? (
                        <>
                          <span className="sr-only">Start</span>{formatDate(p.startDate)}
                          <br />
                          <span className="sr-only">End</span>{formatDate(p.endDate)}
                        </>
                      ) : "—"}
                    </td>
                    <td>
                      {actionsFor(p)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        )}
        {total > pageSize && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line px-4 py-3 text-sm text-muted">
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
      </div>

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
