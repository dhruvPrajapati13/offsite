"use client";

import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Lock, Plus } from "lucide-react";
import { SUPERVISOR_ROLE, ACTIONS, MODULES, MODULE_HINTS, MODULE_LABELS, moduleActions, normalisePermissions, type ActionKey, type ModuleKey, type PermissionMatrix } from "@offsite/shared";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { ProjectAccess } from "@/features/settings/project-access";
import { useCompany, useCompanyId, usePermission } from "@/lib/company";
import { useIsPhone } from "@/lib/use-is-phone";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Field, Input, Select } from "@/components/ui/form";
import { ConfirmDialog, Dialog } from "@/components/ui/overlay";
import { Badge, Card, Spinner } from "@/components/ui/misc";
import { useRoles, type RoleRow } from "@/features/settings/api";

const ACTION_LABELS: Record<ActionKey, string> = { view: "View", create: "Create", edit: "Edit", delete: "Delete", approve: "Approve" };

export default function RolesPage() {
  const companyId = useCompanyId();
  const qc = useQueryClient();
  const { reloadMe } = useAuth();
  const roles = useRoles();
  const admin = useCompany()?.role.isAdmin;
  const canEdit = usePermission("settings", "edit");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [edits, setEdits] = useState<{ roleId: string; base: PermissionMatrix; perms: PermissionMatrix } | null>(null);
  const [saving, setSaving] = useState(false);
  const [creating, setCreating] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const phone = useIsPhone();

  const selected = roles.data?.find((r) => r.id === selectedId) ?? roles.data?.[0];
  // Unsaved edits apply only to the role (and saved version) they were made on.
  const draft: PermissionMatrix =
    selected && edits && edits.roleId === selected.id && edits.base === selected.permissions ? edits.perms : (selected?.permissions ?? {});

  if (roles.isLoading || !selected) return <Spinner />;
  const supervisor = selected.key === SUPERVISOR_ROLE;
  const labels = supervisor ? { ...MODULE_LABELS, companyFinance: "Finance (assigned projects)" } : MODULE_LABELS;
  const hints = supervisor ? { ...MODULE_HINTS, companyFinance: "Only assigned projects with Transactions access. Excludes office entries and company balances." } : MODULE_HINTS;
  const locked = selected.isAdmin || !canEdit;
  const dirty = JSON.stringify(normalisePermissions(draft)) !== JSON.stringify(normalisePermissions(selected.permissions));

  const toggle = (m: ModuleKey, a: ActionKey, on: boolean) => {
    const current = draft;
    const list = new Set(current[m] ?? []);
    if (on) list.add(a);
    else list.delete(a);
    const next: PermissionMatrix = { ...current, [m]: ACTIONS.filter((x) => list.has(x)) };
    if (!on) {
      // Company Finance needs its View tick and the same tick on project finance, so taking either away takes it too.
      const without = m === "companyFinance" || m === "finance";
      if (without && a === "view") next.companyFinance = [];
      else if (m === "finance") next.companyFinance = next.companyFinance?.filter((x) => x !== a);
    }
    setEdits({ roleId: selected.id, base: selected.permissions, perms: normalisePermissions(next) });
  };

  async function save() {
    setSaving(true);
    try {
      await api(`/companies/${companyId}/roles/${selected!.id}`, { method: "PATCH", version: selected!.version, body: { name: selected!.name, permissions: normalisePermissions(draft) } });
      await qc.invalidateQueries({ queryKey: ["roles", companyId] });
      await reloadMe();
      toast.success(`${selected!.name} permissions saved`);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="grid gap-5 lg:grid-cols-[240px_1fr]">
      {admin && <ProjectAccess roles={roles.data ?? []} />}
      {phone ? (
        <div className="flex gap-2">
          <Select aria-label="Role" className="min-w-0 flex-1" value={selected.id} onChange={(e) => setSelectedId(e.target.value)}>
            {roles.data!.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name} ({r.memberCount})
              </option>
            ))}
          </Select>
          {canEdit && (
            <Button variant="secondary" onClick={() => setCreating(true)}>
              <Plus className="h-4 w-4" /> New role
            </Button>
          )}
        </div>
      ) : (
        <Card className="h-fit p-2">
          <ul>
            {roles.data!.map((r) => (
              <li key={r.id}>
                <button
                  onClick={() => setSelectedId(r.id)}
                  className={cn(
                    "flex w-full items-center justify-between rounded-md px-3 py-2 text-left text-sm",
                    r.id === selected.id ? "bg-brand-50 font-medium text-brand-700" : "hover:bg-surface",
                  )}
                >
                  <span className="truncate">{r.name}</span>
                  <span className="num text-xs text-muted">{r.memberCount}</span>
                </button>
              </li>
            ))}
          </ul>
          {canEdit && (
            <button
              onClick={() => setCreating(true)}
              className="mt-1 flex w-full items-center gap-2 rounded-md px-3 py-2 text-sm text-brand-700 hover:bg-surface"
            >
              <Plus className="h-4 w-4" /> New role
            </button>
          )}
        </Card>
      )}

      <Card>
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line px-5 py-4 phone:sticky phone:top-16 phone:z-10 phone:rounded-t-2xl phone:bg-white phone:px-4 phone:py-3">
          <div>
            <h2 className="flex items-center gap-2 text-sm font-semibold">
              {selected.name}
              {selected.isSystem && <Badge>Built-in</Badge>}
            </h2>
            <p className="mt-0.5 text-xs text-muted">
              {selected.isAdmin
                ? "Admins always have full access to everything. This can't be changed."
                : `${selected.memberCount} ${selected.memberCount === 1 ? "person has" : "people have"} this role. Changes apply immediately.`}
            </p>
          </div>
          {!locked && (
            <div className="flex gap-2 phone:w-full phone:*:grow">
              {!selected.isSystem && (
                <Button variant="outline-danger" size="sm" onClick={() => setDeleting(true)}>
                  Delete role
                </Button>
              )}
              <Button size="sm" onClick={save} loading={saving} disabled={!dirty}>
                Save changes
              </Button>
            </div>
          )}
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm phone:min-w-0">
            <thead>
              <tr className="border-b border-line text-xs text-muted">
                <th className="px-5 py-2.5 text-left font-medium phone:sticky phone:left-0 phone:bg-white phone:px-3">Section</th>
                {ACTIONS.map((a) => (
                  <th key={a} className="px-3 py-2.5 text-center font-medium phone:px-1.5 phone:text-[11px]">
                    {ACTION_LABELS[a]}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {MODULES.map((m) => (
                <tr key={m} className="border-b border-line last:border-0">
                  <td className="min-w-48 px-5 py-3 font-medium phone:sticky phone:left-0 phone:min-w-28 phone:bg-white phone:px-3 phone:text-[13px]">
                    {labels[m]}
                    {hints[m] && <span className="mt-0.5 block text-xs font-normal text-muted phone:text-[11px]">{hints[m]}</span>}
                  </td>
                  {ACTIONS.map((a) => {
                    const on = selected.isAdmin || !!draft[m]?.includes(a);
                    if (!moduleActions(m).includes(a)) return <td key={a} />;
                    return (
                      <td key={a} className="px-3 py-3 text-center phone:px-1.5">
                        {locked ? (
                          on ? <span className="text-brand-600">✓</span> : <span className="text-slate-300">—</span>
                        ) : (
                          <input
                            type="checkbox"
                            aria-label={`${labels[m]}: ${ACTION_LABELS[a]}`}
                            className="h-4 w-4 accent-brand-600"
                            checked={on}
                            onChange={(e) => toggle(m, a, e.target.checked)}
                          />
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!selected.isAdmin && (
          <p className="border-t border-line px-5 py-3 text-xs text-muted">
            Tick View to show a section in the person’s menu. Finance also ticks the same boxes for Project finance. Only Admins can open Workflow controls and the Activity log.
          </p>
        )}
        {selected.isAdmin && (
          <p className="flex items-center gap-2 border-t border-line px-5 py-3 text-xs text-muted">
            <Lock className="h-3.5 w-3.5" /> Admin access is fixed so a company can never lock itself out.
          </p>
        )}
      </Card>

      <NewRoleDialog
        open={creating}
        onClose={() => setCreating(false)}
        onCreated={(id) => {
          qc.invalidateQueries({ queryKey: ["roles", companyId] });
          setSelectedId(id);
        }}
      />
      <ConfirmDialog
        open={deleting}
        onClose={() => setDeleting(false)}
        danger
        title="Delete role?"
        confirmLabel="Delete role"
        message={<>The <strong className="text-text">{selected.name}</strong> role will be deleted. Move its members to another role first.</>}
        onConfirm={async () => {
          try {
            await api(`/companies/${companyId}/roles/${selected.id}`, { method: "DELETE" });
            toast.success("Role deleted");
            setDeleting(false);
            setSelectedId(null);
            qc.invalidateQueries({ queryKey: ["roles", companyId] });
          } catch (e) {
            toast.error((e as Error).message);
          }
        }}
      />
    </div>
  );
}

function NewRoleDialog({ open, onClose, onCreated }: { open: boolean; onClose: () => void; onCreated: (id: string) => void }) {
  const companyId = useCompanyId();
  const [name, setName] = useState("");
  const [saving, setSaving] = useState(false);
  return (
    <Dialog open={open} onClose={onClose} title="New role">
      <form
        className="space-y-4 text-text"
        onSubmit={async (e) => {
          e.preventDefault();
          setSaving(true);
          try {
            const role = await api<RoleRow>(`/companies/${companyId}/roles`, {
              method: "POST",
              body: { name, permissions: { project: ["view"] } },
            });
            toast.success("Role created. Now choose what it can do.");
            onCreated(role.id);
            setName("");
            onClose();
          } catch (err) {
            toast.error((err as Error).message);
          } finally {
            setSaving(false);
          }
        }}
      >
        <Field label="Role name" required hint="e.g. Store Keeper, Site Supervisor">
          {(p) => <Input {...p} autoFocus value={name} onChange={(e) => setName(e.target.value)} />}
        </Field>
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={saving} disabled={name.trim().length < 2}>
            Create role
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
