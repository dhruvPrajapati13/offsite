"use client";

import { useParams, useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { Pencil, Search, UserPlus, X } from "lucide-react";
import { PROJECT_CATEGORY_LABELS, PROJECT_STAGE_LABELS } from "@offsite/shared";
import { api } from "@/lib/api";
import { usePermission } from "@/lib/company";
import { formatDate, formatINR } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Checkbox, Input } from "@/components/ui/form";
import { ConfirmDialog, Drawer } from "@/components/ui/overlay";
import { Avatar, Badge, Card, Spinner } from "@/components/ui/misc";
import { useInvalidateProjects, useProject, useProjectMutation, projectActions } from "@/features/projects/api";
import { ProjectFormDrawer } from "@/features/projects/project-form";
import { useDirectory } from "@/features/settings/api";

export default function ProjectSettings() {
  const { companyId, projectId } = useParams<{ companyId: string; projectId: string }>();
  const router = useRouter();
  const { data: p } = useProject(projectId);
  const canEdit = usePermission("project", "edit");
  const canDelete = usePermission("project", "delete");
  const [editing, setEditing] = useState(false);
  const [teamOpen, setTeamOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const remove = useProjectMutation(projectActions.remove);
  if (!p) return <Spinner label="Loading settings" />;

  return (
    <div className="grid max-w-5xl grid-cols-1 gap-5 lg:grid-cols-2">
      <Card className="p-5 phone:p-4">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold">Project details</h2>
          {canEdit && (
            <Button variant="secondary" size="sm" onClick={() => setEditing(true)}>
              <Pencil className="h-3.5 w-3.5" /> Edit
            </Button>
          )}
        </div>
        <dl className="mt-4 grid grid-cols-2 gap-x-6 gap-y-3 text-sm">
          <Item label="Name">{p.name}</Item>
          <Item label="Code">{p.code ?? "—"}</Item>
          <Item label="Client">{p.clientName ?? "—"}</Item>
          <Item label="Branch">{p.branch?.name ?? "—"}</Item>
          <Item label="Category">{PROJECT_CATEGORY_LABELS[p.category as keyof typeof PROJECT_CATEGORY_LABELS] ?? p.category}</Item>
          <Item label="Stage">{PROJECT_STAGE_LABELS[p.stage as keyof typeof PROJECT_STAGE_LABELS] ?? p.stage}</Item>
          <Item label="Start date">{formatDate(p.startDate)}</Item>
          <Item label="End date">{formatDate(p.endDate)}</Item>
          <Item label="Estimated budget">{formatINR(p.estimatedBudget)}</Item>
          <Item label="Site radius">{p.siteRadiusM ? `${p.siteRadiusM} m` : "—"}</Item>
          <Item label="Address" wide>
            {[p.address, p.city].filter(Boolean).join(", ") || "—"}
          </Item>
        </dl>
      </Card>

      <Card className="p-5 phone:p-4">
        <div className="flex items-center justify-between phone:gap-3">
          <div>
            <h2 className="text-sm font-semibold">Team & access</h2>
            <p className="mt-0.5 text-xs text-muted">People who can see this project. Admins and members with access to all projects always can.</p>
          </div>
          {canEdit && (
            <Button variant="secondary" size="sm" onClick={() => setTeamOpen(true)}>
              <UserPlus className="h-3.5 w-3.5" /> Manage
            </Button>
          )}
        </div>
        <ul className="mt-4 divide-y divide-line">
          {p.team.map((m) => (
            <li key={m.memberId} className="flex items-center gap-3 py-2.5">
              <Avatar name={m.name} size="sm" color="#334155" />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm">{m.name}</p>
                <p className="truncate text-xs text-muted">{m.email}</p>
              </div>
              <Badge>{m.roleName}</Badge>
            </li>
          ))}
          {!p.team.length && <li className="py-3 text-sm text-muted">No one assigned yet.</li>}
        </ul>
      </Card>

      {canDelete && (
        <Card className="border-red-200 p-5 lg:col-span-2">
          <h2 className="text-sm font-semibold text-red-700">Delete project</h2>
          <p className="mt-1 text-sm text-muted">Removes the project and its files for everyone. Archive it instead if you may need it later.</p>
          <Button variant="outline-danger" size="sm" className="mt-3" onClick={() => setDeleting(true)}>
            Delete this project
          </Button>
        </Card>
      )}

      <ProjectFormDrawer open={editing} onClose={() => setEditing(false)} project={p} />
      <TeamDrawer open={teamOpen} onClose={() => setTeamOpen(false)} projectId={p.id} current={p.team.map((t) => t.memberId)} />
      <ConfirmDialog
        open={deleting}
        onClose={() => setDeleting(false)}
        danger
        title="Delete project?"
        confirmLabel="Delete project"
        loading={remove.isPending}
        message={<>This removes <strong className="text-text">{p.name}</strong> for everyone.</>}
        onConfirm={() =>
          remove.mutate(
            { id: p.id },
            {
              onSuccess: () => {
                toast.success("Project deleted");
                router.replace(`/c/${companyId}/projects`);
              },
              onError: (e) => toast.error(e.message),
            },
          )
        }
      />
    </div>
  );
}

function Item({ label, wide, children }: { label: string; wide?: boolean; children: React.ReactNode }) {
  return (
    <div className={wide ? "col-span-2" : undefined}>
      <dt className="text-xs text-muted">{label}</dt>
      <dd className="mt-0.5 text-text">{children}</dd>
    </div>
  );
}

function TeamDrawer({ open, onClose, projectId, current }: { open: boolean; onClose: () => void; projectId: string; current: string[] }) {
  const { companyId } = useParams<{ companyId: string }>();
  const directory = useDirectory();
  const invalidate = useInvalidateProjects();
  const [selected, setSelected] = useState<Set<string> | null>(null);
  const [query, setQuery] = useState("");
  const [saving, setSaving] = useState(false);
  const chosen = selected ?? new Set(current);

  const people = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (directory.data ?? []).filter((d) => !q || d.name.toLowerCase().includes(q) || d.email.toLowerCase().includes(q));
  }, [directory.data, query]);

  const close = () => {
    setSelected(null);
    setQuery("");
    onClose();
  };

  async function save() {
    setSaving(true);
    try {
      await api(`/companies/${companyId}/projects/${projectId}/members`, { method: "PUT", body: { memberIds: [...chosen] } });
      await invalidate();
      toast.success("Team updated");
      close();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Drawer
      open={open}
      onClose={close}
      title="Project team"
      description={`${chosen.size} selected`}
      width="max-w-md"
      footer={
        <>
          <Button variant="secondary" onClick={close}>
            Cancel
          </Button>
          <Button onClick={save} loading={saving}>
            Save team
          </Button>
        </>
      }
    >
      <div className="relative mb-3">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
        <Input placeholder="Search people" className="pl-9" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search people" />
        {query && (
          <button className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-muted" onClick={() => setQuery("")} aria-label="Clear search">
            <X className="h-3.5 w-3.5" />
          </button>
        )}
      </div>
      <ul className="space-y-1">
        {people.map((d) => (
          <li key={d.id} className="rounded-md px-2 py-2 hover:bg-surface">
            <Checkbox
              checked={chosen.has(d.id)}
              onChange={(e) => {
                const next = new Set(chosen);
                if (e.target.checked) next.add(d.id);
                else next.delete(d.id);
                setSelected(next);
              }}
              label={
                <span className="flex items-center gap-2">
                  {d.name} <span className="text-xs text-muted">· {d.roleName}</span>
                  {d.allProjects && <Badge tone="brand">All projects</Badge>}
                </span>
              }
              description={d.email}
            />
          </li>
        ))}
      </ul>
    </Drawer>
  );
}
