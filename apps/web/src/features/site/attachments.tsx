"use client";

import { useState, type ReactNode } from "react";
import { toast } from "sonner";
import { File as FileIcon, FileText, Paperclip, X } from "lucide-react";
import { api } from "@/lib/api";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";

/** File as the API returns it (signed links valid for an hour). */
export interface FileDto {
  id: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  url: string;
  downloadUrl: string;
}

const MAX_BYTES = 25 * 1024 * 1024;

/**
 * Picks and uploads photos/documents for a record that isn't saved yet.
 * Pass the returned file ids as `attachmentIds` when saving the record.
 */
export function AttachmentPicker({
  companyId,
  projectId,
  value,
  onChange,
  accept,
  label = "Attach photos or files",
  max = 10,
  trigger,
}: {
  companyId: string;
  /** Omit for records not tied to a project (office expenses, payment requests, leave). */
  projectId?: string | null;
  value: FileDto[];
  onChange: (files: FileDto[]) => void;
  accept?: string;
  label?: string;
  max?: number;
  /** Draws its own button (and whatever sits beside it), with the files listed below. */
  trigger?: (pick: () => void, busy: boolean, full: boolean) => ReactNode;
}) {
  const [input, setInput] = useState<HTMLInputElement | null>(null);
  const [busy, setBusy] = useState(0);

  async function upload(list: FileList) {
    const files = Array.from(list).slice(0, Math.max(0, max - value.length));
    if (list.length > files.length) toast.error(`You can attach up to ${max} files`);
    const added: FileDto[] = [];
    for (const f of files) {
      if (f.size > MAX_BYTES) {
        toast.error(`${f.name} is over 25 MB`);
        continue;
      }
      setBusy((n) => n + 1);
      try {
        const body = new FormData();
        body.append("file", f);
        const url = projectId ? `/companies/${companyId}/projects/${projectId}/attachments` : `/companies/${companyId}/attachments`;
        added.push(await api<FileDto>(url, { method: "POST", body }));
      } catch (e) {
        toast.error(`${f.name}: ${(e as Error).message}`);
      } finally {
        setBusy((n) => n - 1);
      }
    }
    if (added.length) onChange([...value, ...added]);
  }

  const full = value.length >= max;
  const list = value.length > 0 && <AttachmentList files={value} onRemove={(id) => onChange(value.filter((f) => f.id !== id))} />;
  return (
    <div className="space-y-2">
      {trigger ? trigger(() => input?.click(), busy > 0, full) : list}
      {!trigger && !full && (
        <Button variant="secondary" size="sm" onClick={() => input?.click()} loading={busy > 0}>
          <Paperclip className="h-3.5 w-3.5" /> {busy > 0 ? "Uploading…" : label}
        </Button>
      )}
      <input
        ref={setInput}
        type="file"
        multiple
        hidden
        accept={accept}
        onChange={(e) => {
          if (e.target.files?.length) upload(e.target.files);
          e.target.value = "";
        }}
      />
      {trigger && list}
    </div>
  );
}

/** Thumbnails for images, chips for other files. Click opens the file in a new tab. */
export function AttachmentList({ files, onRemove, size = "md" }: { files: FileDto[]; onRemove?: (id: string) => void; size?: "sm" | "md" }) {
  if (!files.length) return null;
  const box = size === "sm" ? "h-12 w-12" : "h-16 w-16";
  return (
    <ul className="flex flex-wrap gap-2 phone:gap-3">
      {files.map((f) => (
        <li key={f.id} className="group relative">
          <a href={f.url} target="_blank" rel="noreferrer" title={f.name} className="block">
            {f.mimeType.startsWith("image/") ? (
              <img src={f.url} alt={f.name} className={cn(box, "rounded-md border border-line object-cover")} />
            ) : (
              <span className={cn(box, "flex flex-col items-center justify-center gap-1 rounded-md border border-line bg-surface px-1 text-center")}>
                {f.mimeType === "application/pdf" ? <FileText className="h-4 w-4 text-red-600" /> : <FileIcon className="h-4 w-4 text-muted" />}
                <span className="w-full truncate text-[10px] text-muted">{f.name}</span>
              </span>
            )}
          </a>
          {onRemove && (
            <button
              type="button"
              onClick={() => onRemove(f.id)}
              aria-label={`Remove ${f.name}`}
              className="absolute -right-1.5 -top-1.5 rounded-full border border-line bg-white p-0.5 text-muted shadow-sm hover:text-red-700 phone:-right-2.5 phone:-top-2.5 phone:p-1.5"
            >
              <X className="h-3 w-3" />
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}
