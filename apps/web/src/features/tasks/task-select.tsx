"use client";

import { SearchSelect } from "@/components/ui/search-select";
import { useTasks } from "./api";

/** Picks a task of the project that isn't finished or cancelled. */
export function TaskSelect({ projectId, value, onChange, current, ...rest }: {
  projectId: string;
  value: string;
  onChange: (id: string) => void;
  /** Already saved on the entry: stays listed even when the task is over. */
  current?: { id: string; name: string } | null;
  id?: string;
  "aria-invalid"?: boolean;
}) {
  const tasks = (useTasks(projectId).data?.tasks ?? []).filter((t) => !t.isGroup && t.status !== "cancelled" && !t.actualEnd);
  return (
    <SearchSelect
      {...rest}
      value={value}
      onChange={onChange}
      placeholder="No task"
      searchPlaceholder="Search tasks"
      options={[
        { value: "", label: "No task" },
        ...(current && !tasks.some((t) => t.id === current.id) ? [{ value: current.id, label: current.name }] : []),
        ...tasks.map((t) => ({ value: t.id, label: t.name })),
      ]}
    />
  );
}
