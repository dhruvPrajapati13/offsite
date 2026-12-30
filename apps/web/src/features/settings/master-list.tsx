"use client";

import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Plus } from "lucide-react";
import { api, ApiError } from "@/lib/api";
import { useCompanyId, usePermission } from "@/lib/company";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Field, Input, Select } from "@/components/ui/form";
import { ConfirmDialog, Dialog } from "@/components/ui/overlay";
import { Card, RowMenu, Spinner } from "@/components/ui/misc";
import { useMasters, type MasterKind, type MasterRow } from "./api";

export interface MasterField {
  key: "name" | "code" | "symbol" | "address" | "groupId";
  label: string;
  required?: boolean;
  placeholder?: string;
  width?: string;
  /** Picks another row of the same list. */
  pick?: boolean;
}

/** Editable list for a company master (branches, departments, cost codes, units). */
export function MasterList({
  kind,
  title,
  description,
  singular,
  fields,
}: {
  kind: MasterKind;
  title: string;
  description: string;
  singular: string;
  fields: MasterField[];
}) {
  const companyId = useCompanyId();
  const qc = useQueryClient();
  const canEdit = usePermission("settings", "edit");
  const list = useMasters(kind);
  const [editing, setEditing] = useState<MasterRow | "new" | null>(null);
  const [values, setValues] = useState<Record<string, string>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [toDelete, setToDelete] = useState<MasterRow | null>(null);

  const open = (row: MasterRow | "new") => {
    setEditing(row);
    setErrors({});
    setValues(Object.fromEntries(fields.map((f) => [f.key, row === "new" ? "" : String(row[f.key] ?? "")])));
  };
  const refresh = () => qc.invalidateQueries({ queryKey: ["masters", companyId, kind] });

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setErrors({});
    try {
      const path = `/companies/${companyId}/masters/${kind}`;
      if (editing === "new") await api(path, { method: "POST", body: values });
      else await api(`${path}/${editing!.id}`, { method: "PATCH", body: values });
      toast.success(`${singular} saved`);
      setEditing(null);
      refresh();
    } catch (err) {
      if (err instanceof ApiError && err.fieldErrors.length) {
        setErrors(Object.fromEntries(err.fieldErrors.map((f) => [f.path, f.message])));
      } else toast.error((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card>
      <div className="flex items-start justify-between gap-4 border-b border-line px-5 py-4 phone:px-4">
        <div>
          <h2 className="text-sm font-semibold">{title}</h2>
          <p className="mt-0.5 text-xs text-muted">{description}</p>
        </div>
        {canEdit && (
          <Button variant="secondary" size="sm" onClick={() => open("new")}>
            <Plus className="h-3.5 w-3.5" /> Add
          </Button>
        )}
      </div>
      {list.isLoading ? (
        <Spinner />
      ) : !list.data?.length ? (
        <p className="px-5 py-6 text-sm text-muted">None added yet.</p>
      ) : (
        <ul className="divide-y divide-line">
          {list.data.map((row) => (
            <li key={row.id} className="flex items-center gap-3 px-5 py-2.5 text-sm phone:px-4 phone:py-1.5">
              {/* On a phone the first two sit side by side and the rest go under them, when filled in. */}
              <div className="contents phone:flex phone:min-w-0 phone:flex-1 phone:flex-wrap phone:gap-x-3">
                {fields.map((f, i) => {
                  const value = f.pick ? list.data.find((r) => r.id === row[f.key])?.name : row[f.key];
                  return (
                    <span
                      key={f.key}
                      className={cn(f.width ?? "flex-1", i === 0 ? "font-medium" : "truncate text-muted", i === 1 && "phone:text-text", i > 1 && (value ? "phone:w-full phone:flex-none phone:text-xs" : "phone:hidden"))}
                    >
                      {value || "—"}
                    </span>
                  );
                })}
              </div>
              {canEdit && (
                <RowMenu
                  items={[
                    { label: "Edit", onClick: () => open(row) },
                    { label: "Delete", danger: true, onClick: () => setToDelete(row) },
                  ]}
                />
              )}
            </li>
          ))}
        </ul>
      )}

      <Dialog open={!!editing} onClose={() => setEditing(null)} title={editing === "new" ? `Add ${singular.toLowerCase()}` : `Edit ${singular.toLowerCase()}`}>
        <form onSubmit={save} className="space-y-4 text-text" noValidate>
          {fields.map((f, i) => (
            <Field key={f.key} label={f.label} required={f.required} error={errors[f.key]}>
              {(p) => f.pick ? (
                <Select {...p} value={values[f.key] ?? ""} onChange={(e) => setValues((v) => ({ ...v, [f.key]: e.target.value }))}>
                  <option value="">None</option>
                  {list.data?.filter((r) => !r[f.key] && (editing === "new" || r.id !== editing?.id)).map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.code} {r.name}
                    </option>
                  ))}
                </Select>
              ) : (
                <Input
                  {...p}
                  autoFocus={i === 0}
                  placeholder={f.placeholder}
                  value={values[f.key] ?? ""}
                  onChange={(e) => setValues((v) => ({ ...v, [f.key]: e.target.value }))}
                />
              )}
            </Field>
          ))}
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setEditing(null)}>
              Cancel
            </Button>
            <Button type="submit" loading={saving}>
              Save
            </Button>
          </div>
        </form>
      </Dialog>
      <ConfirmDialog
        open={!!toDelete}
        onClose={() => setToDelete(null)}
        danger
        title={`Delete ${singular.toLowerCase()}?`}
        confirmLabel="Delete"
        message={<><strong className="text-text">{toDelete?.name}</strong> will no longer be available to pick. Existing records keep it.</>}
        onConfirm={async () => {
          try {
            await api(`/companies/${companyId}/masters/${kind}/${toDelete!.id}`, { method: "DELETE" });
            toast.success(`${singular} deleted`);
            setToDelete(null);
            refresh();
          } catch (err) {
            toast.error((err as Error).message);
          }
        }}
      />
    </Card>
  );
}
