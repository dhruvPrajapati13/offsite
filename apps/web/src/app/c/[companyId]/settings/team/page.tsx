"use client";

import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Check, Copy, Search, UserPlus } from "lucide-react";
import type { Paginated, PendingInvitation, ProjectListItem } from "@offsite/shared";
import { api, ApiError } from "@/lib/api";
import { useAuthOptions } from "@/lib/auth";
import { useCompanyId, usePermission } from "@/lib/company";
import { formatDate } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Checkbox, Field, Input, Select } from "@/components/ui/form";
import { ConfirmDialog, Dialog, Drawer } from "@/components/ui/overlay";
import { Avatar, Badge, Card, ErrorState, RowMenu, Spinner } from "@/components/ui/misc";
import { useCompanyProfile, useInvitations, useMembers, useRoles, type MemberRow } from "@/features/settings/api";

function useAllProjects() {
  const companyId = useCompanyId();
  return useQuery({
    queryKey: ["projects", companyId, "all-for-access"],
    queryFn: async () => {
      // Active and archived, so access can be set on any project.
      const [active, archived] = await Promise.all([
        api<Paginated<ProjectListItem>>(`/companies/${companyId}/projects?pageSize=200`),
        api<Paginated<ProjectListItem>>(`/companies/${companyId}/projects?pageSize=200&status=archived`),
      ]);
      return [...active.items, ...archived.items].sort((a, b) => a.name.localeCompare(b.name));
    },
  });
}

const accessLabel = (a: { allProjects: boolean; projectIds: string[] }) =>
  a.allProjects ? "All projects" : a.projectIds.length === 1 ? "1 project" : `${a.projectIds.length} projects`;

export default function TeamPage() {
  const companyId = useCompanyId();
  const qc = useQueryClient();
  const members = useMembers();
  const invitations = useInvitations();
  const profile = useCompanyProfile();
  const canEdit = usePermission("settings", "edit");
  const [query, setQuery] = useState("");
  const [drawer, setDrawer] = useState<MemberRow | "new" | null>(null);
  const [toRemove, setToRemove] = useState<MemberRow | null>(null);
  const [invited, setInvited] = useState<SignInDetails | null>(null);
  const [toReset, setToReset] = useState<MemberRow | null>(null);
  const authOptions = useAuthOptions();

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (members.data ?? []).filter((m) => !q || m.name.toLowerCase().includes(q) || m.email.toLowerCase().includes(q));
  }, [members.data, query]);

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ["members", companyId] });
    qc.invalidateQueries({ queryKey: ["invitations", companyId] });
    qc.invalidateQueries({ queryKey: ["company", companyId] });
    qc.invalidateQueries({ queryKey: ["roles", companyId] });
    qc.invalidateQueries({ queryKey: ["projects", companyId] });
  };

  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-4 phone:px-4">
        <div>
          <h2 className="text-sm font-semibold">Team & access</h2>
          <p className="mt-0.5 text-xs text-muted">
            {profile.data ? `${profile.data.seatsUsed} of ${profile.data.seatLimit} seats used${invitations.data?.length ? ` · ${invitations.data.length} invited` : ""}` : "People in your company and what they can open"}
          </p>
        </div>
        <div className="flex w-full gap-2 md:w-auto">
          <div className="relative min-w-0 flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
            <Input aria-label="Search members" placeholder="Search" className="w-full pl-9 md:w-52" value={query} onChange={(e) => setQuery(e.target.value)} />
          </div>
          {canEdit && (
            <Button onClick={() => setDrawer("new")}>
              <UserPlus className="h-4 w-4" /> Add member
            </Button>
          )}
        </div>
      </div>
      <PendingInvites invitations={invitations.data ?? []} canEdit={canEdit} onChanged={refresh} />
      {members.isLoading ? (
        <Spinner />
      ) : members.error ? (
        <ErrorState error={members.error} onRetry={() => members.refetch()} />
      ) : (
        <div className="overflow-x-auto">
          <table className="card-table w-full text-sm">
            <thead>
              <tr className="border-b border-line text-left text-xs text-muted">
                <th className="px-5 py-2.5 font-medium">Name</th>
                <th className="px-4 py-2.5 font-medium">Role</th>
                <th className="px-4 py-2.5 font-medium">Access</th>
                <th className="hidden px-4 py-2.5 font-medium md:table-cell">Joined</th>
                <th className="w-12" />
              </tr>
            </thead>
            <tbody>
              {rows.map((m) => (
                <tr key={m.id} className="border-b border-line last:border-0">
                  <td className="px-5 py-3" data-cell="title">
                    <div className="flex items-center gap-3">
                      <Avatar name={m.name} size="sm" color="#334155" />
                      <div className="min-w-0">
                        <p className="truncate font-medium">
                          {m.name} {m.isYou && <span className="text-xs font-normal text-muted">(you)</span>}
                        </p>
                        <p className="truncate text-xs text-muted">{m.email}</p>
                      </div>
                    </div>
                  </td>
                  <td className="px-4 py-3 phone:ml-10 phone:mt-1" data-cell="meta">
                    <Badge tone={m.role.isAdmin ? "brand" : "neutral"}>{m.role.name}</Badge>
                  </td>
                  <td className="px-4 py-3 text-[13px] text-muted" data-cell="status">
                    {accessLabel(m)}
                  </td>
                  <td className="hidden px-4 py-3 text-[13px] text-muted md:table-cell">{formatDate(m.joinedAt)}</td>
                  <td className="px-2" data-cell="menu">
                    {canEdit && (
                      <RowMenu
                        items={[
                          { label: "Edit member", onClick: () => setDrawer(m) },
                          { label: "Reset password", onClick: () => setToReset(m), hidden: m.isYou },
                          { label: "Remove from company", danger: true, onClick: () => setToRemove(m), hidden: m.isYou },
                        ]}
                      />
                    )}
                  </td>
                </tr>
              ))}
              {!rows.length && (
                <tr>
                  <td colSpan={5} className="px-5 py-8 text-center text-sm text-muted">
                    No one matches “{query}”.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      <MemberDrawer
        target={drawer}
        onClose={() => setDrawer(null)}
        onSaved={(result) => {
          refresh();
          // Someone invited by mail shows up under Pending invites; there is nothing to pass on.
          if (result && !result.emailed) setInvited(result);
        }}
      />
      <ConfirmDialog
        open={!!toRemove}
        onClose={() => setToRemove(null)}
        danger
        title="Remove member?"
        confirmLabel="Remove"
        message={
          <>
            <strong className="text-text">{toRemove?.name}</strong> will lose access to this company straight away. Their past work stays.
          </>
        }
        onConfirm={async () => {
          try {
            await api(`/companies/${companyId}/members/${toRemove!.id}`, { method: "DELETE" });
            toast.success(`${toRemove!.name} removed`);
            setToRemove(null);
            refresh();
          } catch (e) {
            toast.error((e as Error).message);
          }
        }}
      />
      <ConfirmDialog
        open={!!toReset}
        onClose={() => setToReset(null)}
        title="Reset password?"
        confirmLabel={authOptions.data?.email ? "Send link" : "Reset password"}
        message={
          authOptions.data?.email ? (
            <>
              <strong className="text-text">{toReset?.name}</strong> gets a mail with a link to choose a new password.
            </>
          ) : (
            <>
              <strong className="text-text">{toReset?.name}</strong> is signed out everywhere and gets a temporary password that you share with them.
            </>
          )
        }
        onConfirm={async () => {
          try {
            setInvited({ ...(await api<SignInDetails>(`/companies/${companyId}/members/${toReset!.id}/reset-password`, { method: "POST" })), reset: true });
            setToReset(null);
          } catch (e) {
            toast.error((e as Error).message);
          }
        }}
      />
      <InvitedDialog invited={invited} onClose={() => setInvited(null)} />
    </Card>
  );
}

function PendingInvites({ invitations, canEdit, onChanged }: { invitations: PendingInvitation[]; canEdit: boolean; onChanged: () => void }) {
  const companyId = useCompanyId();
  const [toCancel, setToCancel] = useState<PendingInvitation | null>(null);

  async function change(i: PendingInvitation, method: "POST" | "DELETE", done: string) {
    try {
      await api(`/companies/${companyId}/members/invitations/${i.id}${method === "POST" ? "/resend" : ""}`, { method });
      toast.success(done);
      setToCancel(null);
    } catch (e) {
      toast.error((e as Error).message);
    }
    // After an error too: they may have joined, or another Admin cancelled it.
    onChanged();
  }

  if (!invitations.length) return null;
  return (
    <section aria-label="Pending invites" className="border-b border-line bg-surface/60">
      <h3 className="px-5 phone:px-4 pt-4 pb-1 text-xs font-medium text-muted">Pending invites</h3>
      <ul>
        {invitations.map((i) => (
          <li key={i.id} className="flex items-center gap-3 border-b border-line py-3 pr-2 pl-5 phone:pl-4 last:border-0">
            <Avatar name={i.name} size="sm" color="#94a3b8" />
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium">{i.name}</p>
              <p className="truncate text-xs text-muted">{i.email}</p>
              <p className="mt-0.5 text-xs text-muted">
                {accessLabel(i)} · {i.expired ? `Expired ${formatDate(i.expiresAt)}` : `Works until ${formatDate(i.expiresAt)}`}
              </p>
            </div>
            <div className="flex shrink-0 flex-col items-end gap-1 sm:flex-row sm:items-center sm:gap-2">
              <Badge tone={i.role.isAdmin ? "brand" : "neutral"}>{i.role.name}</Badge>
              <Badge tone={i.expired ? "red" : "amber"}>{i.expired ? "Expired" : "Pending"}</Badge>
            </div>
            {canEdit && (
              <RowMenu
                label={`Actions for ${i.name}`}
                items={[
                  { label: "Send again", onClick: () => void change(i, "POST", `Sent again to ${i.email}. The earlier mail no longer works.`) },
                  { label: "Cancel invite", danger: true, onClick: () => setToCancel(i) },
                ]}
              />
            )}
          </li>
        ))}
      </ul>
      <ConfirmDialog
        open={!!toCancel}
        onClose={() => setToCancel(null)}
        danger
        title="Cancel invite?"
        confirmLabel="Cancel invite"
        cancelLabel="Keep invite"
        message={
          <>
            The sign-in details sent to <strong className="text-text">{toCancel?.email}</strong> will stop working. You can invite them again later.
          </>
        }
        onConfirm={() => change(toCancel!, "DELETE", `Invite to ${toCancel!.name} cancelled`)}
      />
    </section>
  );
}

interface SignInDetails {
  name: string;
  email: string;
  temporaryPassword: string | null;
  emailed: boolean;
  reset?: boolean;
}

function MemberDrawer({
  target,
  onClose,
  onSaved,
}: {
  target: MemberRow | "new" | null;
  onClose: () => void;
  onSaved: (invited?: SignInDetails) => void;
}) {
  const companyId = useCompanyId();
  const roles = useRoles();
  const projects = useAllProjects();
  const isNew = target === "new";
  const byMail = useAuthOptions().data?.email;
  const [form, setForm] = useState({ name: "", email: "", phone: "", roleId: "", allProjects: false, projectIds: [] as string[] });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [projectQuery, setProjectQuery] = useState("");

  const [loadedFor, setLoadedFor] = useState<typeof target | undefined>(undefined);
  if (target && target !== loadedFor) {
    setLoadedFor(target);
    setErrors({});
    setProjectQuery("");
    if (target === "new") {
      setForm({ name: "", email: "", phone: "", roleId: "", allProjects: false, projectIds: [] });
    } else {
      setForm({ name: target.name, email: target.email, phone: target.phone ?? "", roleId: target.role.id, allProjects: target.allProjects, projectIds: target.projectIds });
    }
  }
  if (!target && loadedFor) setLoadedFor(undefined);

  // Roles may arrive after typing starts. A late default must not reset the invite form.
  const fallback = roles.data?.find((r) => r.key === "site_engineer") ?? roles.data?.[0];
  const roleId = form.roleId || (isNew ? fallback?.id : undefined);
  const role = roles.data?.find((r) => r.id === roleId);
  const isSelf = !isNew && !!target?.isYou;
  const filteredProjects = (projects.data ?? []).filter((p) => !projectQuery || p.name.toLowerCase().includes(projectQuery.toLowerCase()));

  async function save() {
    setSaving(true);
    setErrors({});
    try {
      if (isNew) {
        const res = await api<SignInDetails>(`/companies/${companyId}/members`, {
          method: "POST",
          body: { ...form, roleId, phone: form.phone || null },
        });
        onSaved(res);
        toast.success(res.emailed ? `Invite sent to ${res.email}` : `${res.name} added`);
      } else {
        await api(`/companies/${companyId}/members/${(target as MemberRow).id}`, {
          method: "PATCH",
          body: { name: form.name, email: form.email, phone: form.phone.trim() || null, roleId: form.roleId, allProjects: form.allProjects, projectIds: form.projectIds },
        });
        onSaved();
        toast.success("Member updated");
      }
      onClose();
    } catch (err) {
      if (err instanceof ApiError && err.fieldErrors.length) setErrors(Object.fromEntries(err.fieldErrors.map((f) => [f.path, f.message])));
      else toast.error((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Drawer
      open={!!target}
      onClose={onClose}
      title={isNew ? "Add member" : "Edit member"}
      description={isNew ? (byMail ? "They'll get a mail with their login ID and password, and join when they sign in." : "They'll get a temporary password to sign in.") : (target as MemberRow | null)?.email}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={save} loading={saving} disabled={!roleId}>
            {!isNew ? "Save" : byMail ? "Send invite" : "Add member"}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="Full name" required error={errors.name}>
          {(p) => <Input {...p} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />}
        </Field>
        {isNew ? (
          <div className="grid grid-cols-2 gap-4 phone:grid-cols-1">
            <Field label="Email" required error={errors.email}>
              {(p) => <Input {...p} type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />}
            </Field>
            <Field label="Phone" error={errors.phone}>
              {(p) => <Input {...p} type="tel" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />}
            </Field>
          </div>
        ) : (
          <>
            <Field
              label="Email"
              required
              error={errors.email}
              hint={target && form.email.trim().toLowerCase() !== target.email ? "They'll sign in with this new email from now on. Their password stays the same." : "Used to sign in."}
            >
              {(p) => <Input {...p} type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />}
            </Field>
            <Field label="Mobile" error={errors.phone} hint="Staff and worker parties with the same mobile number are linked to this login, so they see their petty cash.">
              {(p) => <Input {...p} type="tel" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />}
            </Field>
          </>
        )}
        <Field label="Role" required error={errors.roleId} hint={isSelf ? "You can’t change your own role or project access. Ask another Admin." : role?.isAdmin ? "Admins can do everything, on every project." : undefined}>
          {(p) => (
            <Select {...p} disabled={isSelf} value={roleId ?? ""} onChange={(e) => setForm({ ...form, roleId: e.target.value })}>
              {roles.data?.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </Select>
          )}
        </Field>

        {!role?.isAdmin && !isSelf && (
          <div className="rounded-lg border border-line p-4">
            <p className="text-[13px] font-medium">Project access</p>
            <div className="mt-3">
              <Checkbox
                label="All projects"
                description="Includes projects created later"
                checked={form.allProjects}
                onChange={(e) => setForm({ ...form, allProjects: e.target.checked })}
              />
            </div>
            {!form.allProjects && (
              <div className="mt-4">
                <Input placeholder="Filter projects" aria-label="Filter projects" value={projectQuery} onChange={(e) => setProjectQuery(e.target.value)} />
                <ul className="mt-2 max-h-72 space-y-0.5 overflow-y-auto">
                  {filteredProjects.map((p) => (
                    <li key={p.id} className="rounded-md px-2 py-1.5 hover:bg-surface">
                      <Checkbox
                        label={
                          <span>
                            {p.name} {p.status === "archived" && <span className="text-xs text-muted">(archived)</span>}
                          </span>
                        }
                        checked={form.projectIds.includes(p.id)}
                        onChange={(e) =>
                          setForm({
                            ...form,
                            projectIds: e.target.checked ? [...form.projectIds, p.id] : form.projectIds.filter((id) => id !== p.id),
                          })
                        }
                      />
                    </li>
                  ))}
                  {!filteredProjects.length && <li className="px-2 py-2 text-sm text-muted">No projects.</li>}
                </ul>
                <p className="mt-2 text-xs text-muted">{form.projectIds.length} selected</p>
              </div>
            )}
          </div>
        )}
      </div>
    </Drawer>
  );
}

function InvitedDialog({ invited, onClose }: { invited: SignInDetails | null; onClose: () => void }) {
  const [copied, setCopied] = useState(false);
  if (!invited) return null;
  const text = `Sign in to Offsite at ${typeof window !== "undefined" ? window.location.origin : ""}/login\nEmail: ${invited.email}\nTemporary password: ${invited.temporaryPassword}`;
  return (
    <Dialog
      open
      onClose={onClose}
      title={invited.reset ? `New password for ${invited.name}` : `${invited.name} has been added`}
      footer={<Button onClick={onClose}>Done</Button>}
    >
      {invited.temporaryPassword ? (
        <div className="space-y-3">
          <p>Share these sign-in details with them. They&apos;ll be asked to choose their own password. This password won&apos;t be shown again.</p>
          <pre className="whitespace-pre-wrap rounded-lg bg-surface p-3 font-mono text-[13px] text-text">{text}</pre>
          <Button
            variant="secondary"
            size="sm"
            onClick={async () => {
              await navigator.clipboard.writeText(text);
              setCopied(true);
              setTimeout(() => setCopied(false), 2000);
            }}
          >
            {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />} {copied ? "Copied" : "Copy details"}
          </Button>
        </div>
      ) : invited.emailed ? (
        <p>We&apos;ve sent a mail to {invited.email}. If it doesn&apos;t arrive, check the address and use Reset password to send it again.</p>
      ) : (
        <p>They already have an Offsite account, so they can sign in with their existing password and switch to this company.</p>
      )}
    </Dialog>
  );
}
