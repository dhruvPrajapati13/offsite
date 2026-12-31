"use client";

import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Building2, ChevronDown } from "lucide-react";
import { toast } from "sonner";
import { PROJECT_SECTIONS, SECTION_KEYS, roleSections, type ProjectSection, type PermissionMatrix } from "@offsite/shared";
import { api } from "@/lib/api";
import { useCompanyId } from "@/lib/company";
import { Button } from "@/components/ui/button";
import { Checkbox, Field } from "@/components/ui/form";
import { SearchSelect } from "@/components/ui/search-select";
import { Card, ErrorState, Spinner } from "@/components/ui/misc";
import { useAllProjects, useMembers, type MemberRow, type RoleRow } from "./api";

export function ProjectAccess({ roles }: { roles: RoleRow[] }) {
  const [open, setOpen] = useState(false);
  return (
    <Card className="lg:col-span-2">
      <button type="button" className="flex w-full items-center gap-3 px-5 py-4 text-left" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Building2 className="size-5 text-brand-600" />
        <span className="grow">
          <span className="block text-sm font-semibold">Project access</span>
          <span className="block text-xs text-muted">Choose the projects and sections each person can open.</span>
        </span>
        <ChevronDown className={open ? "size-4 rotate-180" : "size-4"} />
      </button>
      {open && <Picker roles={roles} />}
    </Card>
  );
}

function Picker({ roles }: { roles: RoleRow[] }) {
  const members = useMembers();
  const projects = useAllProjects();
  const [personId, setPerson] = useState("");
  const [projectId, setProject] = useState("");
  if (members.error || projects.error) return <ErrorState error={members.error ?? projects.error} onRetry={() => { members.refetch(); projects.refetch(); }} />;
  if (!members.data || !projects.data) return <Spinner />;
  const people = members.data.filter((m) => !m.role.isAdmin);
  const person = people.find((m) => m.id === personId);
  const role = roles.find((r) => r.id === person?.role.id);
  return (
    <div className="space-y-4 border-t border-line p-5">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Team member">{(props) => (
          <SearchSelect {...props} value={personId} onChange={setPerson} placeholder="Choose a person" searchPlaceholder="Search team"
            options={people.map((m) => ({ value: m.id, label: m.name, hint: m.email }))} />
        )}</Field>
        <Field label="Project">{(props) => (
          <SearchSelect {...props} value={projectId} onChange={setProject} placeholder="Choose a project" searchPlaceholder="Search projects"
            options={projects.data!.map((p) => ({ value: p.id, label: p.name, hint: [p.code, p.status === "archived" && "Archived", person && (person.allProjects || person.projectIds.includes(p.id)) && "Assigned"].filter(Boolean).join(" · ") }))} />
        )}</Field>
      </div>
      {!people.length && <p className="text-sm text-muted">Admins already have full access. Add a team member in Team &amp; access.</p>}
      {!projects.data.length && <p className="text-sm text-muted">Create a project to assign access.</p>}
      {person && projectId && role && <Sections key={person.id + projectId} person={person} projectId={projectId} permissions={role.permissions} projectIds={projects.data.map((p) => p.id)} />}
    </div>
  );
}

function Sections({ person, projectId, permissions, projectIds }: {
  person: MemberRow; projectId: string; permissions: PermissionMatrix; projectIds: string[];
}) {
  const companyId = useCompanyId();
  const qc = useQueryClient();
  const assigned = person.allProjects || person.projectIds.includes(projectId);
  const override = person.projectSections[projectId];
  const defaults = roleSections(permissions);
  const [enabled, enable] = useState(assigned);
  const [custom, setCustom] = useState(!!override || !defaults.length);
  const [selected, select] = useState<ProjectSection[]>(override ?? defaults);
  const [saving, setSaving] = useState(false);
  const checked = custom ? selected : defaults;
  const dirty = enabled !== assigned || (enabled && (custom !== !!override || (custom && SECTION_KEYS.some((k) => selected.includes(k) !== !!override?.includes(k)))));
  async function save() {
    setSaving(true);
    try {
      const allProjects = person.allProjects && enabled;
      const ids = new Set(person.allProjects && !enabled ? projectIds : person.projectIds);
      if (!enabled) ids.delete(projectId);
      else if (!allProjects) ids.add(projectId);
      const projectSections = Object.fromEntries(Object.entries(person.projectSections).filter(([id]) => projectIds.includes(id) && (allProjects || ids.has(id))));
      if (enabled && custom) projectSections[projectId] = selected;
      else delete projectSections[projectId];
      await api(`/companies/${companyId}/members/${person.id}`, { method: "PATCH", body: { allProjects, projectIds: [...ids], projectSections } });
      await Promise.all(["members", "projects"].map((key) => qc.invalidateQueries({ queryKey: [key, companyId] })));
      toast.success("Project access saved");
    } catch (error) {
      toast.error((error as Error).message);
    } finally {
      setSaving(false);
    }
  }
  return (
    <fieldset disabled={saving} className="space-y-4">
      <Checkbox label="Allow access to this project" checked={enabled} onChange={(e) => enable(e.target.checked)} />
      {!enabled && person.allProjects && <p className="text-sm text-amber-800">This changes All projects to individual assignments for the remaining projects. Future projects will need to be assigned.</p>}
      {enabled && <>
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
          <Checkbox label={`Use ${person.role.name} defaults`} disabled={!defaults.length} checked={!custom} onChange={(e) => { setCustom(!e.target.checked); select(defaults); }} />
          <button type="button" className="text-xs font-medium text-brand-700" onClick={() => { setCustom(true); select(checked.length === SECTION_KEYS.length ? [] : [...SECTION_KEYS]); }}>
            {checked.length === SECTION_KEYS.length ? "Clear all" : "Select all"}
          </button>
        </div>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
          {SECTION_KEYS.map((key) => (
            <Checkbox key={key} label={PROJECT_SECTIONS[key]} checked={checked.includes(key)} onChange={(e) => {
              setCustom(true);
              select(e.target.checked ? [...checked, key] : checked.filter((item) => item !== key));
            }} />
          ))}
        </div>
        <p className="text-xs text-muted">{checked.length ? "These choices control project tabs. Actions and company-wide access still follow the role." : "Choose at least one section or turn off project access."}</p>
      </>}
      <div className="flex justify-end"><Button size="sm" onClick={save} disabled={!dirty || (enabled && !checked.length)} loading={saving}>Save project access</Button></div>
    </fieldset>
  );
}
