"use client";

import { useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { toast } from "sonner";
import { materialCategorySchema, materialSchema, type MaterialInput } from "@offsite/shared";
import { api } from "@/lib/api";
import { useCompanyId } from "@/lib/company";
import { handleFormError } from "@/lib/forms";
import { Button } from "@/components/ui/button";
import { Field, Input, Select, Textarea } from "@/components/ui/form";
import { Dialog, Drawer } from "@/components/ui/overlay";
import { useMasters } from "@/features/settings/api";
import { useInvalidateMaterials, useMaterialCategories, type MaterialView } from "./api";

interface Props {
  open: boolean;
  onClose: () => void;
  material?: MaterialView;
  defaultCategoryId?: string;
  defaultName?: string;
  onSaved?: (m: MaterialView) => void;
}

/** Add or edit a material in the company library. */
export function MaterialFormDrawer(props: Props) {
  return props.open ? <MaterialForm {...props} /> : null;
}

function MaterialForm({ open, onClose, material, defaultCategoryId, defaultName, onSaved }: Props) {
  const companyId = useCompanyId();
  const invalidate = useInvalidateMaterials();
  const categories = useMaterialCategories();
  const units = useMasters("units");
  const [newCategory, setNewCategory] = useState(false);
  const form = useForm({
    resolver: zodResolver(materialSchema),
    defaultValues: {
      name: material?.name ?? defaultName ?? "",
      categoryId: material?.category?.id ?? defaultCategoryId ?? "",
      unit: material?.unit ?? "",
      specs: material?.specs ?? "",
      hsnCode: material?.hsnCode ?? "",
    } satisfies MaterialInput,
  });
  const {
    register: r,
    handleSubmit,
    setError,
    setValue,
    formState: { errors, isSubmitting },
  } = form;

  const submit = handleSubmit(async (values) => {
    try {
      const saved = await api<MaterialView>(material ? `/companies/${companyId}/materials/${material.id}` : `/companies/${companyId}/materials`, {
        method: material ? "PATCH" : "POST",
        version: material?.version,
        body: values,
      });
      await invalidate();
      toast.success(material ? "Material updated" : "Material added to the library");
      onSaved?.(saved);
      onClose();
    } catch (e) {
      handleFormError(e, setError);
    }
  });

  return (
    <Drawer
      open={open}
      onClose={onClose}
      title={material ? "Edit material" : "New material"}
      description="Materials are shared by every project in the company."
      width="max-w-md"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={submit} loading={isSubmitting}>
            Save
          </Button>
        </>
      }
    >
      <form onSubmit={submit} className="space-y-4">
        <Field label="Material name" required error={errors.name?.message}>
          {(p) => <Input {...p} placeholder="e.g. PPC Cement" {...r("name")} />}
        </Field>
        <Field label="Category" error={errors.categoryId?.message}>
          {(p) => (
            <div className="flex gap-2">
              <Select {...p} {...r("categoryId")} className="flex-1">
                <option value="">No category</option>
                {categories.data?.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </Select>
              <Button variant="secondary" onClick={() => setNewCategory(true)}>
                + New
              </Button>
            </div>
          )}
        </Field>
        <Field label="Unit" required error={errors.unit?.message} hint="e.g. bags, cum, kg, nos">
          {(p) => (
            <>
              <Input {...p} list="material-units" placeholder="bags" {...r("unit")} />
              <datalist id="material-units">
                {units.data?.map((u) => (
                  <option key={u.id} value={u.symbol ?? u.name}>
                    {u.name}
                  </option>
                ))}
              </datalist>
            </>
          )}
        </Field>
        <Field label="HSN code" error={errors.hsnCode?.message}>
          {(p) => <Input {...p} placeholder="2523" {...r("hsnCode")} />}
        </Field>
        <Field label="Specifications" error={errors.specs?.message}>
          {(p) => <Textarea {...p} rows={3} placeholder="Brand, grade, size…" {...r("specs")} />}
        </Field>
      </form>
      <CategoryDialog
        open={newCategory}
        onClose={() => setNewCategory(false)}
        onSaved={(c) => setValue("categoryId", c.id, { shouldDirty: true })}
      />
    </Drawer>
  );
}

/** Add or rename a material category. */
export function CategoryDialog({
  open,
  onClose,
  category,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  category?: { id: string; name: string };
  onSaved?: (c: { id: string; name: string }) => void;
}) {
  return open ? <CategoryDialogInner open={open} onClose={onClose} category={category} onSaved={onSaved} /> : null;
}

function CategoryDialogInner({ open, onClose, category, onSaved }: Parameters<typeof CategoryDialog>[0]) {
  const companyId = useCompanyId();
  const invalidate = useInvalidateMaterials();
  const form = useForm({ resolver: zodResolver(materialCategorySchema), defaultValues: { name: category?.name ?? "" } });
  const submit = form.handleSubmit(async (values) => {
    try {
      const saved = await api<{ id: string; name: string }>(
        category ? `/companies/${companyId}/material-categories/${category.id}` : `/companies/${companyId}/material-categories`,
        { method: category ? "PATCH" : "POST", body: values },
      );
      await invalidate();
      onSaved?.(saved);
      onClose();
    } catch (e) {
      handleFormError(e, form.setError);
    }
  });
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={category ? "Rename category" : "New category"}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={submit} loading={form.formState.isSubmitting}>
            Save
          </Button>
        </>
      }
    >
      {/* Stop the submit bubbling (through the portal) to a form this dialog was opened from. */}
      <form
        onSubmit={(e) => {
          e.stopPropagation();
          submit(e);
        }}
        className="text-text"
      >
        <Field label="Category name" required error={form.formState.errors.name?.message}>
          {(p) => <Input {...p} autoFocus placeholder="e.g. Cement & Concrete" {...form.register("name")} />}
        </Field>
      </form>
    </Dialog>
  );
}
