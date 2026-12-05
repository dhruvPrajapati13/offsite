"use client";

import { useRef, useState } from "react";
import { toast } from "sonner";
import { Upload } from "lucide-react";
import { DRAWING_CATEGORIES, DRAWING_CATEGORY_LABELS, drawingSchema } from "@offsite/shared";
import { api, ApiError } from "@/lib/api";
import { useCompanyId } from "@/lib/company";
import { formatFileSize } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Field, Input, Select, Textarea } from "@/components/ui/form";
import { Drawer } from "@/components/ui/overlay";
import { drawingsPath, useInvalidateDrawings, type DrawingDetail } from "./api";

const MAX_BYTES = 25 * 1024 * 1024;

/**
 * Upload a new drawing (name, category, notes) or a new version of an existing one (notes only).
 * Mounts fresh on each open.
 */
export function DrawingUploadDrawer(props: {
  open: boolean;
  onClose: () => void;
  projectId: string;
  /** When set, uploads a new version of this drawing. */
  drawing?: { id: string; name: string; nextVersion: number };
  defaultCategory?: string;
  onSaved?: (d: DrawingDetail) => void;
}) {
  return props.open ? <UploadForm {...props} /> : null;
}

function UploadForm({
  onClose,
  projectId,
  drawing,
  defaultCategory,
  onSaved,
}: {
  onClose: () => void;
  projectId: string;
  drawing?: { id: string; name: string; nextVersion: number };
  defaultCategory?: string;
  onSaved?: (d: DrawingDetail) => void;
}) {
  const companyId = useCompanyId();
  const invalidate = useInvalidateDrawings(projectId);
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [name, setName] = useState("");
  const [category, setCategory] = useState(defaultCategory && defaultCategory !== "all" ? defaultCategory : "architectural");
  const [notes, setNotes] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);

  function pick(f: File | undefined) {
    if (!f) return;
    if (f.size > MAX_BYTES) return toast.error(`${f.name} is over 25 MB`);
    setFile(f);
    setErrors((e) => ({ ...e, file: "" }));
    if (!drawing && !name) setName(f.name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").trim());
  }

  async function submit(e?: React.FormEvent) {
    e?.preventDefault();
    const next: Record<string, string> = {};
    if (!file) next.file = "Choose a file";
    if (!drawing) {
      const parsed = drawingSchema.safeParse({ name, category, notes });
      if (!parsed.success) for (const i of parsed.error.issues) next[String(i.path[0])] = i.message;
    }
    setErrors(next);
    if (Object.values(next).some(Boolean)) return;

    const body = new FormData();
    body.append("file", file!);
    if (notes.trim()) body.append("notes", notes.trim());
    if (!drawing) {
      body.append("name", name.trim());
      body.append("category", category);
    }
    setSaving(true);
    try {
      const saved = await api<DrawingDetail>(
        drawing ? `${drawingsPath(companyId, projectId)}/${drawing.id}/versions` : drawingsPath(companyId, projectId),
        { method: "POST", body },
      );
      await invalidate();
      toast.success(drawing ? `Version ${drawing.nextVersion} uploaded` : "Drawing uploaded");
      onSaved?.(saved);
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
      open
      onClose={onClose}
      title={drawing ? `Upload version ${drawing.nextVersion}` : "Upload drawing"}
      description={drawing ? drawing.name : "PDFs and images can be previewed and pinned with comments."}
      width="max-w-lg"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={() => submit()} loading={saving}>
            Upload
          </Button>
        </>
      }
    >
      <form onSubmit={submit} className="space-y-4" noValidate>
        <div>
          <button
            type="button"
            onClick={() => input.current?.click()}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              pick(e.dataTransfer.files[0]);
            }}
            className="flex w-full flex-col items-center gap-2 rounded-lg border-2 border-dashed border-line px-4 py-8 text-sm text-muted hover:border-brand-500 hover:bg-brand-50/40"
          >
            <Upload className="h-5 w-5" />
            {file ? (
              <span className="text-text">
                {file.name} <span className="text-muted">· {formatFileSize(file.size)}</span>
              </span>
            ) : (
              <span>Click to choose a file or drop it here (up to 25 MB)</span>
            )}
          </button>
          <input ref={input} type="file" hidden onChange={(e) => pick(e.target.files?.[0])} />
          {errors.file && <p className="mt-1 text-xs text-red-600">{errors.file}</p>}
        </div>
        {!drawing && (
          <>
            <Field label="Drawing name" required error={errors.name}>
              {(p) => <Input {...p} value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Ground floor plan" />}
            </Field>
            <Field label="Category" error={errors.category}>
              {(p) => (
                <Select {...p} value={category} onChange={(e) => setCategory(e.target.value)}>
                  {DRAWING_CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {DRAWING_CATEGORY_LABELS[c]}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
          </>
        )}
        <Field label={drawing ? "What changed?" : "Notes"} error={errors.notes}>
          {(p) => <Textarea {...p} rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} />}
        </Field>
        <button type="submit" hidden />
      </form>
    </Drawer>
  );
}
