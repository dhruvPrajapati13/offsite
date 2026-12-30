"use client";

import { useParams } from "next/navigation";
import { useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ChevronRight, Download, File as FileIcon, FileImage, FileText, Folder, FolderPlus, Upload } from "lucide-react";
import { api } from "@/lib/api";
import { usePermission } from "@/lib/company";
import { formatDate, formatFileSize } from "@/lib/format";
import { cn } from "@/lib/utils";
import { PdfPreview } from "@/components/common/pdf-preview";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/form";
import { ConfirmDialog, Dialog } from "@/components/ui/overlay";
import { Card, EmptyState, ErrorState, RowMenu, Spinner } from "@/components/ui/misc";

interface FileRow {
  id: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  createdAt: string;
  createdByName: string | null;
  url: string;
  downloadUrl: string;
}
interface FolderRow {
  id: string;
  name: string;
  fileCount: number;
}
interface Listing {
  breadcrumb: { id: string; name: string }[];
  folders: FolderRow[];
  files: FileRow[];
}

const MAX_BYTES = 25 * 1024 * 1024;

function iconFor(mime: string) {
  if (mime.startsWith("image/")) return <FileImage className="h-4 w-4 text-sky-600" />;
  if (mime === "application/pdf") return <FileText className="h-4 w-4 text-red-600" />;
  return <FileIcon className="h-4 w-4 text-muted" />;
}

export default function ProjectFiles() {
  const { companyId, projectId } = useParams<{ companyId: string; projectId: string }>();
  const base = `/companies/${companyId}/projects/${projectId}`;
  const qc = useQueryClient();
  const canEdit = usePermission("project", "edit");
  const canDelete = usePermission("project", "delete");

  const [folderId, setFolderId] = useState<string | null>(null);
  const [uploading, setUploading] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [folderDialog, setFolderDialog] = useState<{ mode: "create" } | { mode: "rename"; folder: FolderRow } | null>(null);
  const [toDelete, setToDelete] = useState<{ kind: "file" | "folder"; id: string; name: string } | null>(null);
  const [preview, setPreview] = useState<FileRow | null>(null);
  const input = useRef<HTMLInputElement>(null);

  const key = ["files", companyId, projectId, folderId];
  const listing = useQuery({
    queryKey: key,
    queryFn: () => api<Listing>(`${base}/files${folderId ? `?folderId=${folderId}` : ""}`),
  });
  const refresh = () => qc.invalidateQueries({ queryKey: ["files", companyId, projectId] });

  async function upload(files: FileList | File[]) {
    const list = Array.from(files);
    const tooBig = list.filter((f) => f.size > MAX_BYTES);
    if (tooBig.length) toast.error(`${tooBig.map((f) => f.name).join(", ")} is over 25 MB and was skipped`);
    let ok = 0;
    for (const f of list.filter((f) => f.size <= MAX_BYTES)) {
      setUploading(f.name);
      const body = new FormData();
      body.append("file", f);
      if (folderId) body.append("folderId", folderId);
      try {
        await api(`${base}/files`, { method: "POST", body });
        ok++;
      } catch (e) {
        toast.error(`${f.name}: ${(e as Error).message}`);
      }
    }
    setUploading(null);
    if (ok) toast.success(ok === 1 ? "File uploaded" : `${ok} files uploaded`);
    refresh();
  }

  async function confirmDelete() {
    if (!toDelete) return;
    try {
      await api(`${base}/${toDelete.kind === "file" ? "files" : "folders"}/${toDelete.id}`, { method: "DELETE" });
      toast.success(`${toDelete.kind === "file" ? "File" : "Folder"} deleted`);
      setToDelete(null);
      refresh();
    } catch (e) {
      toast.error((e as Error).message);
    }
  }

  const data = listing.data;
  return (
    <div
      onDragOver={(e) => {
        if (!canEdit) return;
        e.preventDefault();
        setDragOver(true);
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(e) => {
        if (!canEdit) return;
        e.preventDefault();
        setDragOver(false);
        if (e.dataTransfer.files.length) upload(e.dataTransfer.files);
      }}
    >
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <nav aria-label="Folder path" className="flex flex-wrap items-center gap-1 text-sm phone:[&_button]:py-1.5">
          <button onClick={() => setFolderId(null)} className={cn("hover:text-brand-700", folderId ? "text-muted" : "font-medium")}>
            All files
          </button>
          {data?.breadcrumb.map((b, i) => (
            <span key={b.id} className="flex items-center gap-1">
              <ChevronRight className="h-3.5 w-3.5 text-muted" />
              <button
                onClick={() => setFolderId(b.id)}
                className={cn("hover:text-brand-700", i === data.breadcrumb.length - 1 ? "font-medium" : "text-muted")}
              >
                {b.name}
              </button>
            </span>
          ))}
        </nav>
        {canEdit && (
          <div className="flex gap-2 phone:w-full phone:*:grow">
            <Button variant="secondary" onClick={() => setFolderDialog({ mode: "create" })}>
              <FolderPlus className="h-4 w-4" /> New folder
            </Button>
            <Button onClick={() => input.current?.click()} loading={!!uploading}>
              <Upload className="h-4 w-4" /> {uploading ? `Uploading ${uploading}` : "Upload"}
            </Button>
            <input
              ref={input}
              type="file"
              multiple
              hidden
              onChange={(e) => {
                if (e.target.files?.length) upload(e.target.files);
                e.target.value = "";
              }}
            />
          </div>
        )}
      </div>

      <Card className={cn("transition-colors", dragOver && "border-brand-500 bg-brand-50/40")}>
        {listing.isLoading ? (
          <Spinner label="Loading files" />
        ) : listing.error ? (
          <ErrorState error={listing.error} onRetry={() => listing.refetch()} />
        ) : !data?.folders.length && !data?.files.length ? (
          <EmptyState icon={<Folder className="h-5 w-5" />} title="This folder is empty">
            {canEdit ? "Upload drawings, contracts or photos, or drag files here." : "No files have been added yet."}
          </EmptyState>
        ) : (
          <table className="card-table w-full text-sm">
            <thead>
              <tr className="border-b border-line text-left text-xs text-muted">
                <th className="px-4 py-2.5 font-medium">Name</th>
                <th className="px-4 py-2.5 font-medium">Added by</th>
                <th className="px-4 py-2.5 font-medium">Date</th>
                <th className="px-4 py-2.5 text-right font-medium">Size</th>
                <th className="w-12" />
              </tr>
            </thead>
            <tbody>
              {data.folders.map((f) => (
                <tr key={f.id} className="cursor-pointer border-b border-line hover:bg-surface/70" onClick={() => setFolderId(f.id)}>
                  <td data-cell="title" className="px-4 py-2.5">
                    <span className="flex items-center gap-2.5 font-medium">
                      <Folder className="h-4 w-4 fill-amber-100 text-amber-600" /> {f.name}
                    </span>
                  </td>
                  <td className="px-4 py-2.5 text-muted">—</td>
                  <td className="px-4 py-2.5 text-muted">—</td>
                  <td data-cell="meta" className="num px-4 py-2.5 text-right text-muted">{f.fileCount} files</td>
                  <td data-cell="menu" className="px-2" onClick={(e) => e.stopPropagation()}>
                    <RowMenu
                      items={[
                        { label: "Open", onClick: () => setFolderId(f.id) },
                        { label: "Rename", onClick: () => setFolderDialog({ mode: "rename", folder: f }), hidden: !canEdit },
                        { label: "Delete", danger: true, onClick: () => setToDelete({ kind: "folder", id: f.id, name: f.name }), hidden: !canDelete },
                      ]}
                    />
                  </td>
                </tr>
              ))}
              {data.files.map((f) => (
                <tr key={f.id} className="border-b border-line last:border-0 hover:bg-surface/70">
                  <td data-cell="title" className="px-4 py-2.5">
                    <button onClick={() => setPreview(f)} className="flex items-center gap-2.5 text-left hover:text-brand-700 phone:w-full">
                      {iconFor(f.mimeType)} <span className="truncate phone:whitespace-normal">{f.name}</span>
                    </button>
                  </td>
                  <td className="px-4 py-2.5 text-muted">{f.createdByName ?? "—"}</td>
                  <td data-cell="status" className="px-4 py-2.5 text-muted">{formatDate(f.createdAt)}</td>
                  <td data-cell="meta" className="num px-4 py-2.5 text-right text-muted">{formatFileSize(f.sizeBytes)}</td>
                  <td data-cell="menu" className="px-2">
                    <RowMenu
                      items={[
                        { label: "Preview", onClick: () => setPreview(f) },
                        { label: "Download", onClick: () => window.open(f.downloadUrl, "_blank") },
                        { label: "Delete", danger: true, onClick: () => setToDelete({ kind: "file", id: f.id, name: f.name }), hidden: !canDelete },
                      ]}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
      {canEdit && <p className="mt-2 text-xs text-muted"><span className="phone:hidden">Tip: drag files onto the list to upload. </span>Up to 25 MB each.</p>}

      <FolderDialog
        state={folderDialog}
        onClose={() => setFolderDialog(null)}
        onSave={async (name) => {
          if (folderDialog?.mode === "rename") {
            await api(`${base}/folders/${folderDialog.folder.id}`, { method: "PATCH", body: { name } });
          } else {
            await api(`${base}/folders`, { method: "POST", body: { name, parentId: folderId } });
          }
          refresh();
        }}
      />
      <ConfirmDialog
        open={!!toDelete}
        onClose={() => setToDelete(null)}
        onConfirm={confirmDelete}
        danger
        title={`Delete ${toDelete?.kind}?`}
        confirmLabel="Delete"
        message={<><strong className="text-text">{toDelete?.name}</strong> will be removed for everyone on this project.</>}
      />
      <PreviewDialog file={preview} onClose={() => setPreview(null)} />
    </div>
  );
}

function FolderDialog({
  state,
  onClose,
  onSave,
}: {
  state: { mode: "create" } | { mode: "rename"; folder: FolderRow } | null;
  onClose: () => void;
  onSave: (name: string) => Promise<void>;
}) {
  const [name, setName] = useState("");
  const [saving, setSaving] = useState(false);
  const [lastState, setLastState] = useState(state);
  if (state !== lastState) {
    setLastState(state);
    setName(state?.mode === "rename" ? state.folder.name : "");
  }
  return (
    <Dialog open={!!state} onClose={onClose} title={state?.mode === "rename" ? "Rename folder" : "New folder"}>
      <form
        className="space-y-4 text-text"
        onSubmit={async (e) => {
          e.preventDefault();
          if (!name.trim()) return;
          setSaving(true);
          try {
            await onSave(name.trim());
            onClose();
          } catch (err) {
            toast.error((err as Error).message);
          } finally {
            setSaving(false);
          }
        }}
      >
        <Field label="Folder name" required>
          {(p) => <Input {...p} autoFocus value={name} onChange={(e) => setName(e.target.value)} />}
        </Field>
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={saving} disabled={!name.trim()}>
            Save
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

function PreviewDialog({ file, onClose }: { file: FileRow | null; onClose: () => void }) {
  if (!file) return null;
  const isImage = file.mimeType.startsWith("image/");
  const isPdf = file.mimeType === "application/pdf";
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 phone:p-2" role="dialog" aria-modal="true" aria-label={file.name}>
      <div className="absolute inset-0 bg-ink-950/70" onClick={onClose} />
      <div className="relative flex max-h-full w-full max-w-4xl flex-col overflow-hidden rounded-xl bg-white shadow-2xl">
        <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-3">
          <p className="min-w-0 truncate text-sm font-medium">{file.name}</p>
          <div className="flex shrink-0 gap-2">
            <a href={file.downloadUrl} className="inline-flex h-8 items-center gap-1.5 rounded-md border border-line px-3 text-[13px] hover:bg-surface phone:h-10">
              <Download className="h-3.5 w-3.5" /> Download
            </a>
            <Button variant="secondary" size="sm" onClick={onClose}>
              Close
            </Button>
          </div>
        </div>
        <div className="flex min-h-64 flex-1 items-center justify-center overflow-auto bg-surface">
          {isImage ? (
            <img src={file.url} alt={file.name} className="max-h-[75vh] object-contain" />
          ) : isPdf ? (
            <PdfPreview url={file.url} name={file.name} className="h-[75vh] w-full" />
          ) : (
            <EmptyState icon={<FileIcon className="h-5 w-5" />} title="No preview for this file type">
              Download it to open on your computer.
            </EmptyState>
          )}
        </div>
      </div>
    </div>
  );
}
