"use client";

import { SearchSelect } from "@/components/ui/search-select";
import { useEquipment } from "./api";

/** Picks a machine: those on the project first, then the ones not on any project. */
export function EquipmentSelect({ value, onChange, projectId, current, ...rest }: {
  value: string;
  onChange: (id: string) => void;
  /** Left out: every machine of the company. */
  projectId?: string;
  /** Already saved on the entry: stays listed even if it has moved since. */
  current?: { id: string; name: string } | null;
  id?: string;
  "aria-invalid"?: boolean;
  "aria-label"?: string;
}) {
  const list = useEquipment({ active: true });
  const rows = (list.data ?? []).filter((e) => !projectId || !e.project || e.project.id === projectId);
  const known = rows.some((e) => e.id === current?.id);
  return (
    <SearchSelect
      {...rest}
      value={value}
      onChange={onChange}
      placeholder="No equipment"
      searchPlaceholder="Search equipment"
      options={[
        { value: "", label: "No equipment" },
        ...(current && !known ? [{ value: current.id, label: current.name }] : []),
        ...rows.filter((e) => e.project).map((e) => ({ value: e.id, label: e.name, hint: e.code, group: projectId ? "On this project" : "On a project" })),
        ...rows.filter((e) => !e.project).map((e) => ({ value: e.id, label: e.name, hint: e.code, group: "Not on a project" })),
      ]}
    />
  );
}
