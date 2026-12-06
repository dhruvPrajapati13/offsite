"use client";

import { useMemo, useState } from "react";
import { Search } from "lucide-react";
import { usePermission } from "@/lib/company";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/form";
import { Drawer } from "@/components/ui/overlay";
import { EmptyState, Spinner } from "@/components/ui/misc";
import { fmtQty, useMaterialCategories, useMaterialLibrary, useProjectMaterials, type MaterialView } from "./api";
import { MaterialFormDrawer } from "./material-form";

export interface PickedMaterial {
  material: MaterialView;
  /** Current stock on the project (stock mode only). */
  stock?: number;
}

/**
 * Picks materials: from the company library ("Material library", with "+ New Material"), or from what the
 * project has in stock ("Materials inventory", for used, wastage, transfer and return).
 */
export function MaterialPickerDrawer(props: {
  open: boolean;
  onClose: () => void;
  onPick: (picked: PickedMaterial[]) => void;
  mode: "library" | "stock";
  projectId: string;
  /** Already on the form: shown ticked. */
  selectedIds?: string[];
}) {
  return props.open ? <Picker {...props} /> : null;
}

function Picker({ open, onClose, onPick, mode, projectId, selectedIds = [] }: Parameters<typeof MaterialPickerDrawer>[0]) {
  const canEdit = usePermission("project", "edit");
  const [search, setSearch] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [picked, setPicked] = useState<Map<string, PickedMaterial>>(new Map());
  const [creating, setCreating] = useState(false);
  const categories = useMaterialCategories();
  const library = useMaterialLibrary({ search: search.trim() || undefined, categoryId: categoryId || undefined });
  const project = useProjectMaterials(projectId, { search: search.trim() || undefined, categoryId: categoryId || undefined });

  const rows: PickedMaterial[] = useMemo(() => {
    if (mode === "library") return (library.data ?? []).map((m) => ({ material: m }));
    return (project.data?.groups ?? []).flatMap((g) => g.items.map((i) => ({ material: i.material, stock: i.stock })));
  }, [mode, library.data, project.data]);
  const loading = mode === "library" ? library.isLoading : project.isLoading;

  const toggle = (row: PickedMaterial) =>
    setPicked((m) => {
      const next = new Map(m);
      if (next.has(row.material.id)) next.delete(row.material.id);
      else next.set(row.material.id, row);
      return next;
    });

  return (
    <Drawer
      open={open}
      onClose={onClose}
      title={mode === "library" ? "Material library" : "Materials inventory"}
      width="max-w-lg"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={!picked.size}
            onClick={() => {
              onPick([...picked.values()]);
              onClose();
            }}
          >
            Next{picked.size ? ` (${picked.size})` : ""}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <div className="flex gap-2">
          <Select className="w-40" value={categoryId} onChange={(e) => setCategoryId(e.target.value)} aria-label="Category">
            <option value="">All categories</option>
            {categories.data?.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-muted" aria-hidden />
            <Input className="pl-9" placeholder="Search material" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search material" autoFocus />
          </div>
        </div>
        <div className="flex items-center justify-between text-xs">
          <span className="font-medium text-muted">Selected materials ({picked.size})</span>
          {mode === "library" && canEdit && (
            <button type="button" className="font-medium text-brand-600 hover:underline" onClick={() => setCreating(true)}>
              + New material
            </button>
          )}
        </div>
        {loading ? (
          <Spinner />
        ) : !rows.length ? (
          <EmptyState title={mode === "stock" ? "No materials on this project yet" : "No materials found"}>
            {mode === "stock" ? "Receive material first; it then shows here with its stock." : "Try another search, or add a new material."}
          </EmptyState>
        ) : (
          <ul className="space-y-1.5">
            {rows.map((row) => {
              const already = selectedIds.includes(row.material.id);
              const on = picked.has(row.material.id) || already;
              return (
                <li key={row.material.id}>
                  <label
                    className={cn(
                      "flex cursor-pointer items-center gap-3 rounded-lg border px-3 py-2.5 text-sm",
                      on ? "border-brand-300 bg-brand-50/50" : "border-line hover:bg-surface",
                      already && "cursor-default opacity-60",
                    )}
                  >
                    <input type="checkbox" className="h-4 w-4 accent-brand-600" checked={on} disabled={already} onChange={() => toggle(row)} />
                    <span className="flex-1">
                      <span className="block font-medium text-text">{row.material.name}</span>
                      {row.stock !== undefined ? (
                        <span className="text-xs text-muted">Current stock: {fmtQty(row.stock)}</span>
                      ) : (
                        row.material.category && <span className="text-xs text-muted">{row.material.category.name}</span>
                      )}
                    </span>
                    <span className="text-xs text-muted">Unit: {row.material.unit}</span>
                  </label>
                </li>
              );
            })}
          </ul>
        )}
      </div>
      <MaterialFormDrawer
        open={creating}
        onClose={() => setCreating(false)}
        defaultName={search.trim()}
        defaultCategoryId={categoryId || undefined}
        onSaved={(m) => setPicked((prev) => new Map(prev).set(m.id, { material: m }))}
      />
    </Drawer>
  );
}
