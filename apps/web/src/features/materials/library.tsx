"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Boxes, Pencil, Plus, Search, Trash2 } from "lucide-react";
import { api } from "@/lib/api";
import { useCompanyId, usePermission } from "@/lib/company";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/form";
import { ConfirmDialog } from "@/components/ui/overlay";
import { Card, EmptyState, ErrorState, PageHeader, RowMenu, Spinner } from "@/components/ui/misc";
import { useInvalidateMaterials, useMaterialCategories, useMaterialLibrary, type MaterialCategory, type MaterialView } from "./api";
import { CategoryDialog, MaterialFormDrawer } from "./material-form";

/** Library page: the company's material categories and materials, used by every project. */
export function MaterialLibrary() {
  const companyId = useCompanyId();
  const canEdit = usePermission("project", "edit");
  const invalidate = useInvalidateMaterials();
  const [search, setSearch] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const categories = useMaterialCategories();
  const list = useMaterialLibrary({ search: search.trim() || undefined, categoryId: categoryId || undefined });
  const [editing, setEditing] = useState<MaterialView | null>(null);
  const [creating, setCreating] = useState(false);
  const [categoryDialog, setCategoryDialog] = useState<{ category?: MaterialCategory } | null>(null);
  const [deleting, setDeleting] = useState<{ kind: "material"; item: MaterialView } | { kind: "category"; item: MaterialCategory } | null>(null);
  const [busy, setBusy] = useState(false);

  async function confirmDelete() {
    if (!deleting) return;
    setBusy(true);
    try {
      await api(
        deleting.kind === "material" ? `/companies/${companyId}/materials/${deleting.item.id}` : `/companies/${companyId}/material-categories/${deleting.item.id}`,
        { method: "DELETE" },
      );
      await invalidate();
      if (deleting.kind === "category" && categoryId === deleting.item.id) setCategoryId("");
      toast.success(deleting.kind === "material" ? "Material removed from the library" : "Category deleted");
      setDeleting(null);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const total = categories.data?.reduce((s, c) => s + c.materialCount, 0);

  return (
    <div>
      <PageHeader
        title="Library"
        description="Material library shared by all projects: categories, materials and their units."
        actions={
          canEdit && (
            <Button onClick={() => setCreating(true)}>
              <Plus className="h-4 w-4" /> New material
            </Button>
          )
        }
      />
      <div className="grid gap-5 lg:grid-cols-[260px_1fr]">
        <Card className="h-fit p-2">
          <div className="flex items-center justify-between px-2 py-1.5">
            <h2 className="text-[13px] font-semibold text-muted">Categories</h2>
            {canEdit && (
              <Button size="sm" variant="ghost" onClick={() => setCategoryDialog({})}>
                <Plus className="h-3.5 w-3.5" /> Add
              </Button>
            )}
          </div>
          <CategoryButton active={!categoryId} label="All materials" count={total} onClick={() => setCategoryId("")} />
          {categories.data?.map((c) => (
            <div key={c.id} className="group flex items-center">
              <CategoryButton active={categoryId === c.id} label={c.name} count={c.materialCount} onClick={() => setCategoryId(c.id)} />
              {canEdit && (
                <RowMenu
                  label={`Actions for ${c.name}`}
                  items={[
                    { label: "Rename", icon: <Pencil className="h-3.5 w-3.5" />, onClick: () => setCategoryDialog({ category: c }) },
                    { label: "Delete", icon: <Trash2 className="h-3.5 w-3.5" />, danger: true, onClick: () => setDeleting({ kind: "category", item: c }) },
                  ]}
                />
              )}
            </div>
          ))}
        </Card>

        <Card>
          <div className="border-b border-line p-3">
            <div className="relative max-w-sm">
              <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-muted" aria-hidden />
              <Input className="pl-9" placeholder="Search material" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search material" />
            </div>
          </div>
          {list.isLoading ? (
            <Spinner />
          ) : list.error ? (
            <ErrorState error={list.error} onRetry={() => list.refetch()} />
          ) : !list.data?.length ? (
            <EmptyState
              icon={<Boxes className="h-5 w-5" />}
              title={search || categoryId ? "No materials match" : "No materials yet"}
              action={canEdit && !search && <Button onClick={() => setCreating(true)}>Add the first material</Button>}
            >
              {!search && !categoryId && "Add cement, steel, blocks and the rest once; every project picks from this list."}
            </EmptyState>
          ) : (
            <div className="overflow-x-auto">
              <table className="card-table w-full text-sm">
                <thead>
                  <tr className="border-b border-line text-left text-xs text-muted">
                    <th className="px-4 py-2.5 font-medium">Material</th>
                    <th className="px-4 py-2.5 font-medium">Category</th>
                    <th className="px-4 py-2.5 font-medium">Unit</th>
                    <th className="px-4 py-2.5 font-medium">HSN</th>
                    <th className="px-4 py-2.5 font-medium">Specifications</th>
                    <th className="w-10" />
                  </tr>
                </thead>
                <tbody>
                  {list.data.map((m) => (
                    <tr key={m.id} className="border-b border-line last:border-0 hover:bg-surface/60">
                      <td data-cell="title" className="px-4 py-2.5 font-medium text-text">{m.name}</td>
                      <td data-cell="meta" className="px-4 py-2.5 text-muted">{m.category?.name ?? "—"}</td>
                      <td data-cell="amount" className="px-4 py-2.5">{m.unit}</td>
                      <td className="px-4 py-2.5 text-muted">{m.hsnCode ?? "—"}</td>
                      <td data-cell={m.specs ? "meta" : undefined} className="max-w-xs truncate px-4 py-2.5 text-muted" title={m.specs ?? undefined}>
                        {m.specs ?? "—"}
                      </td>
                      <td data-cell="menu" className="px-2">
                        {canEdit && (
                          <RowMenu
                            label={`Actions for ${m.name}`}
                            items={[
                              { label: "Edit", icon: <Pencil className="h-3.5 w-3.5" />, onClick: () => setEditing(m) },
                              { label: "Delete", icon: <Trash2 className="h-3.5 w-3.5" />, danger: true, onClick: () => setDeleting({ kind: "material", item: m }) },
                            ]}
                          />
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      </div>

      <MaterialFormDrawer open={creating} onClose={() => setCreating(false)} defaultCategoryId={categoryId || undefined} />
      <MaterialFormDrawer open={!!editing} onClose={() => setEditing(null)} material={editing ?? undefined} />
      <CategoryDialog open={!!categoryDialog} onClose={() => setCategoryDialog(null)} category={categoryDialog?.category} />
      <ConfirmDialog
        open={!!deleting}
        onClose={() => setDeleting(null)}
        onConfirm={confirmDelete}
        loading={busy}
        danger
        title={deleting?.kind === "category" ? "Delete category?" : "Remove material?"}
        confirmLabel="Delete"
        message={
          deleting?.kind === "category"
            ? `“${deleting.item.name}” can be deleted only when no material uses it.`
            : `“${deleting?.item.name}” leaves the library. Entries already made keep it.`
        }
      />
    </div>
  );
}

function CategoryButton({ active, label, count, onClick }: { active: boolean; label: string; count?: number; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "flex flex-1 items-center justify-between rounded-md px-2.5 py-2 text-left text-sm",
        active ? "bg-brand-50 font-medium text-brand-700" : "text-text hover:bg-surface",
      )}
    >
      <span className="truncate">{label}</span>
      {count !== undefined && <span className="ml-2 text-xs text-muted">{count}</span>}
    </button>
  );
}
