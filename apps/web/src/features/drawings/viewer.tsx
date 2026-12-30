"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Check, CheckCircle2, Download, File as FileIcon, MapPin, MessageSquare, RotateCcw, Upload, X, XCircle } from "lucide-react";
import { DRAWING_CATEGORIES, DRAWING_CATEGORY_LABELS } from "@offsite/shared";
import { api } from "@/lib/api";
import { useCompanyId, usePermission } from "@/lib/company";
import { formatDate } from "@/lib/format";
import { useIsPhone } from "@/lib/use-is-phone";
import { cn } from "@/lib/utils";
import { PdfPreview } from "@/components/common/pdf-preview";
import { Button } from "@/components/ui/button";
import { Field, Input, Select, Textarea } from "@/components/ui/form";
import { ConfirmDialog, Dialog, Sheet } from "@/components/ui/overlay";
import { Badge, ErrorState, RowMenu, Spinner } from "@/components/ui/misc";
import {
  drawingsPath,
  reviewLabel,
  reviewTone,
  useDrawing,
  useDrawingComments,
  useInvalidateDrawings,
  type DrawingComment,
  type DrawingDetail,
  type DrawingVersion,
} from "./api";
import { DrawingUploadDrawer } from "./upload-drawer";

const timeFmt = new Intl.DateTimeFormat("en-IN", { day: "2-digit", month: "short", hour: "numeric", minute: "2-digit" });

/** Full-screen drawing viewer: file preview with pinned comments, versions, review and comments. */
export function DrawingViewer({ projectId, drawingId, onClose }: { projectId: string; drawingId: string | null; onClose: () => void }) {
  if (!drawingId || typeof document === "undefined") return null;
  return createPortal(<Viewer projectId={projectId} drawingId={drawingId} onClose={onClose} />, document.body);
}

function Viewer({ projectId, drawingId, onClose }: { projectId: string; drawingId: string; onClose: () => void }) {
  const companyId = useCompanyId();
  const qc = useQueryClient();
  const phone = useIsPhone();
  const invalidate = useInvalidateDrawings(projectId);
  const canEdit = usePermission("project", "edit");
  const canDelete = usePermission("project", "delete");
  const canApprove = usePermission("project", "approve");
  const detail = useDrawing(projectId, drawingId);
  const [versionId, setVersionId] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [review, setReview] = useState<{ version: DrawingVersion; status: "approved" | "rejected" } | null>(null);
  const [pinMode, setPinMode] = useState(false);
  const [draftPin, setDraftPin] = useState<{ x: number; y: number } | null>(null);
  const [activeComment, setActiveComment] = useState<string | null>(null);
  const overlayOpen = uploading || editing || deleting || !!review;

  const d = detail.data;
  const version = d?.versions.find((v) => v.id === versionId) ?? d?.versions[0] ?? null;
  const comments = useDrawingComments(projectId, drawingId, version?.id ?? null);
  const base = `${drawingsPath(companyId, projectId)}/${drawingId}`;
  const commentsKey = ["drawings", companyId, projectId, drawingId, "comments", version?.id ?? null];

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || overlayOpen) return;
      if (draftPin || pinMode) {
        setDraftPin(null);
        setPinMode(false);
      } else onClose();
    };
    document.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [onClose, overlayOpen, draftPin, pinMode]);

  function selectVersion(id: string) {
    setVersionId(id);
    setDraftPin(null);
    setPinMode(false);
    setActiveComment(null);
  }

  async function postComment(body: string, pin: { x: number; y: number } | null) {
    if (!version) return false;
    try {
      const list = await api<DrawingComment[]>(`${base}/versions/${version.id}/comments`, { method: "POST", body: { body, x: pin?.x ?? null, y: pin?.y ?? null } });
      qc.setQueryData(commentsKey, list);
      await invalidate();
      return true;
    } catch (e) {
      toast.error((e as Error).message);
      return false;
    }
  }

  async function toggleResolved(c: DrawingComment) {
    try {
      const list = await api<DrawingComment[]>(`${base}/versions/${version!.id}/comments/${c.id}`, { method: "PATCH", body: { resolved: !c.resolved } });
      qc.setQueryData(commentsKey, list);
      await invalidate();
    } catch (e) {
      toast.error((e as Error).message);
    }
  }

  async function remove() {
    try {
      await api(base, { method: "DELETE" });
      toast.success("Drawing deleted");
      await invalidate();
      onClose();
    } catch (e) {
      toast.error((e as Error).message);
    }
  }

  const file = version?.file ?? null;
  const isImage = !!file?.mimeType.startsWith("image/");
  const isPdf = file?.mimeType === "application/pdf";
  const pinned = (comments.data ?? []).filter((c) => c.x !== null && c.y !== null);

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-white" role="dialog" aria-modal="true" aria-label={d?.name ?? "Drawing"}>
      <header className="flex items-center gap-3 border-b border-line px-4 py-3">
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-base font-semibold">{d?.name ?? "Loading…"}</h2>
          {d && (
            <p className="text-xs text-muted">
              {DRAWING_CATEGORY_LABELS[d.category as keyof typeof DRAWING_CATEGORY_LABELS] ?? d.category} · {d.versions.length} version
              {d.versions.length === 1 ? "" : "s"}
            </p>
          )}
        </div>
        {file && (
          <a
            href={file.downloadUrl}
            className="hidden h-8 items-center gap-1.5 rounded-md border border-line px-3 text-[13px] hover:bg-surface sm:inline-flex"
          >
            <Download className="h-3.5 w-3.5" /> Download
          </a>
        )}
        {d && (
          <RowMenu
            label="Drawing actions"
            items={[
              { label: "Upload new version", onClick: () => setUploading(true), hidden: !canEdit },
              { label: "Rename or recategorise", onClick: () => setEditing(true), hidden: !canEdit },
              { label: "Download this version", onClick: () => file && window.open(file.downloadUrl, "_blank"), hidden: !file },
              { label: "Delete drawing", danger: true, onClick: () => setDeleting(true), hidden: !canDelete },
            ]}
          />
        )}
        <Button variant="ghost" size="icon" onClick={onClose} aria-label="Close viewer">
          <X className="h-4 w-4" />
        </Button>
      </header>

      {detail.isLoading ? (
        <Spinner label="Loading drawing" />
      ) : detail.error || !d || !version ? (
        <ErrorState error={detail.error} onRetry={() => detail.refetch()} />
      ) : (
        <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
          {/* Preview */}
          <div className="relative flex min-h-[45vh] flex-1 flex-col bg-surface">
            {isImage && (
              <div className="flex items-center justify-between gap-2 border-b border-line bg-white px-4 py-2 text-xs text-muted">
                <span>{pinMode ? `${phone ? "Tap" : "Click on"} the drawing to drop a pin` : `${pinned.length} pinned comment${pinned.length === 1 ? "" : "s"}`}</span>
                <Button
                  size="sm"
                  variant={pinMode ? "primary" : "secondary"}
                  onClick={() => {
                    setPinMode((m) => !m);
                    setDraftPin(null);
                  }}
                >
                  <MapPin className="h-3.5 w-3.5" /> {pinMode ? "Cancel pin" : "Add pin"}
                </Button>
              </div>
            )}
            <div className="flex flex-1 items-start justify-center overflow-auto p-4">
              {!file ? (
                <p className="text-sm text-muted">The file for this version is missing.</p>
              ) : isImage ? (
                <PinnedImage
                  src={file.url}
                  alt={`${d.name} V${version.version}`}
                  pins={pinned}
                  pinMode={pinMode}
                  draftPin={draftPin}
                  activeComment={activeComment}
                  onPinClick={(c) => setActiveComment(c.id)}
                  onPlace={(pt) => setDraftPin(pt)}
                  onCancelDraft={() => setDraftPin(null)}
                  onSubmitDraft={async (text) => {
                    const ok = await postComment(text, draftPin);
                    if (ok) {
                      setDraftPin(null);
                      setPinMode(false);
                    }
                    return ok;
                  }}
                />
              ) : isPdf ? (
                <PdfPreview url={file.url} name={d.name} className="h-[70vh] w-full rounded-md border border-line bg-white lg:h-full" />
              ) : (
                <div className="flex flex-col items-center gap-3 py-16 text-center text-sm text-muted">
                  <FileIcon className="h-8 w-8" />
                  <p>
                    <span className="font-medium text-text">{file.name}</span> can’t be previewed here.
                  </p>
                  <a href={file.downloadUrl} className="font-medium text-brand-700 hover:underline">
                    Download to open it
                  </a>
                </div>
              )}
            </div>
          </div>

          {/* Side panel */}
          <aside className="flex w-full flex-col border-t border-line lg:w-96 lg:border-l lg:border-t-0">
            <div className="flex-1 space-y-5 overflow-y-auto p-4">
              <section>
                <div className="mb-2 flex items-center justify-between">
                  <h3 className="text-sm font-semibold">Versions</h3>
                  {canEdit && (
                    <Button size="sm" variant="secondary" onClick={() => setUploading(true)}>
                      <Upload className="h-3.5 w-3.5" /> New version
                    </Button>
                  )}
                </div>
                <ul className="space-y-2">
                  {d.versions.map((v) => (
                    <li key={v.id}>
                      <VersionCard
                        v={v}
                        selected={v.id === version.id}
                        onSelect={() => selectVersion(v.id)}
                        canApprove={canApprove}
                        onReview={(status) => setReview({ version: v, status })}
                      />
                    </li>
                  ))}
                </ul>
              </section>

              <section>
                <h3 className="mb-2 flex items-center gap-1.5 text-sm font-semibold">
                  <MessageSquare className="h-4 w-4 text-muted" /> Comments on V{version.version}
                </h3>
                {comments.isLoading ? (
                  <p className="text-sm text-muted">Loading…</p>
                ) : !comments.data?.length ? (
                  <p className="text-sm text-muted">No comments yet.{isImage ? " Use “Add pin” to mark a spot on the drawing." : ""}</p>
                ) : (
                  <ul className="space-y-2">
                    {comments.data.map((c) => (
                      <li
                        key={c.id}
                        className={cn(
                          "rounded-lg border p-2.5 text-sm",
                          activeComment === c.id ? "border-brand-500 bg-brand-50/50" : "border-line",
                          c.resolved && "opacity-60",
                        )}
                        onMouseEnter={() => setActiveComment(c.id)}
                      >
                        <div className="flex items-start gap-2">
                          <span
                            className={cn(
                              "mt-0.5 inline-flex h-5 min-w-5 items-center justify-center rounded-full px-1 text-[11px] font-semibold text-white",
                              c.x !== null ? "bg-amber-500" : "bg-slate-400",
                            )}
                            title={c.x !== null ? "Pinned on the drawing" : "General comment"}
                          >
                            {c.number}
                          </span>
                          <div className="min-w-0 flex-1">
                            <p className={cn("whitespace-pre-wrap break-words", c.resolved && "line-through")}>{c.body}</p>
                            <p className="mt-1 text-xs text-muted">
                              {c.authorName} · {timeFmt.format(new Date(c.createdAt))}
                            </p>
                          </div>
                          {(c.isMine || canEdit) && (
                            <button
                              onClick={() => toggleResolved(c)}
                              className="rounded p-1 text-muted hover:bg-surface hover:text-text"
                              title={c.resolved ? "Reopen" : "Mark resolved"}
                              aria-label={c.resolved ? `Reopen comment ${c.number}` : `Resolve comment ${c.number}`}
                            >
                              {c.resolved ? <RotateCcw className="h-3.5 w-3.5" /> : <Check className="h-3.5 w-3.5" />}
                            </button>
                          )}
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            </div>
            <CommentComposer key={version.id} onSubmit={(text) => postComment(text, null)} />
          </aside>
        </div>
      )}

      {d && (
        <DrawingUploadDrawer
          open={uploading}
          onClose={() => setUploading(false)}
          projectId={projectId}
          drawing={{ id: d.id, name: d.name, nextVersion: Math.max(...d.versions.map((v) => v.version)) + 1 }}
          onSaved={(saved) => {
            qc.setQueryData(["drawings", companyId, projectId, drawingId], saved);
            selectVersion(saved.versions[0].id);
          }}
        />
      )}
      {d && editing && <EditDrawingDialog drawing={d} base={base} onClose={() => setEditing(false)} onSaved={(saved) => qc.setQueryData(["drawings", companyId, projectId, drawingId], saved)} invalidate={invalidate} />}
      {review && (
        <ReviewDialog
          review={review}
          drawingName={d?.name ?? ""}
          base={base}
          onClose={() => setReview(null)}
          onSaved={async (saved) => {
            qc.setQueryData(["drawings", companyId, projectId, drawingId], saved);
            await invalidate();
          }}
        />
      )}
      <ConfirmDialog
        open={deleting}
        onClose={() => setDeleting(false)}
        onConfirm={remove}
        danger
        title="Delete drawing?"
        confirmLabel="Delete"
        message={
          <>
            <strong className="text-text">{d?.name}</strong> and all its versions and comments will be removed for everyone on this project.
          </>
        }
      />
    </div>
  );
}

function VersionCard({
  v,
  selected,
  onSelect,
  canApprove,
  onReview,
}: {
  v: DrawingVersion;
  selected: boolean;
  onSelect: () => void;
  canApprove: boolean;
  onReview: (status: "approved" | "rejected") => void;
}) {
  return (
    <div className={cn("rounded-lg border p-3", selected ? "border-brand-500 bg-brand-50/40" : "border-line")}>
      <button onClick={onSelect} className="flex w-full items-start justify-between gap-2 text-left" aria-pressed={selected}>
        <span>
          <span className="text-sm font-semibold">V{v.version}</span>
          <span className="block text-xs text-muted">
            {v.createdByName ?? "Someone"} · {formatDate(v.createdAt)}
            {v.commentCount ? ` · ${v.commentCount} comment${v.commentCount === 1 ? "" : "s"}` : ""}
          </span>
        </span>
        <Badge tone={reviewTone[v.status]}>{reviewLabel[v.status]}</Badge>
      </button>
      {v.notes && <p className="mt-2 whitespace-pre-wrap text-xs text-text">{v.notes}</p>}
      {v.status !== "pending" && (
        <p className="mt-2 text-xs text-muted">
          {v.status === "approved" ? "Approved" : "Rejected"} by {v.reviewedByName ?? "someone"}
          {v.reviewedAt ? ` on ${formatDate(v.reviewedAt)}` : ""}
          {v.reviewNote ? `: “${v.reviewNote}”` : ""}
        </p>
      )}
      {v.status === "pending" && canApprove && (
        <div className="mt-2.5 flex gap-2">
          <Button size="sm" variant="secondary" className="text-emerald-700" onClick={() => onReview("approved")}>
            <CheckCircle2 className="h-3.5 w-3.5" /> Approve
          </Button>
          <Button size="sm" variant="outline-danger" onClick={() => onReview("rejected")}>
            <XCircle className="h-3.5 w-3.5" /> Reject
          </Button>
        </div>
      )}
    </div>
  );
}

function PinnedImage({
  src,
  alt,
  pins,
  pinMode,
  draftPin,
  activeComment,
  onPinClick,
  onPlace,
  onCancelDraft,
  onSubmitDraft,
}: {
  src: string;
  alt: string;
  pins: DrawingComment[];
  pinMode: boolean;
  draftPin: { x: number; y: number } | null;
  activeComment: string | null;
  onPinClick: (c: DrawingComment) => void;
  onPlace: (pt: { x: number; y: number }) => void;
  onCancelDraft: () => void;
  onSubmitDraft: (text: string) => Promise<boolean>;
}) {
  const img = useRef<HTMLImageElement>(null);
  const phone = useIsPhone();
  return (
    <div className="relative inline-block max-w-full select-none">
      <img
        ref={img}
        src={src}
        alt={alt}
        draggable={false}
        className={cn("block max-h-[75vh] max-w-full rounded-md border border-line bg-white", pinMode && "cursor-crosshair")}
        onClick={(e) => {
          if (!pinMode || !img.current) return;
          const r = img.current.getBoundingClientRect();
          const clamp = (n: number) => Math.min(1, Math.max(0, n));
          onPlace({ x: clamp((e.clientX - r.left) / r.width), y: clamp((e.clientY - r.top) / r.height) });
        }}
      />
      {pins.map((c) => (
        <button
          key={c.id}
          onClick={() => onPinClick(c)}
          title={`${c.number}. ${c.body}`}
          aria-label={`Comment ${c.number}: ${c.body}`}
          className={cn(
            "absolute flex h-6 min-w-6 phone:h-8 phone:min-w-8 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border-2 border-white px-1 text-[11px] font-semibold text-white shadow-md",
            c.resolved ? "bg-slate-400 opacity-60" : "bg-amber-500",
            activeComment === c.id && "ring-2 ring-brand-500 ring-offset-1",
          )}
          style={{ left: `${c.x! * 100}%`, top: `${c.y! * 100}%` }}
        >
          {c.number}
        </button>
      ))}
      {draftPin && (
        <>
          <span
            className="absolute h-6 w-6 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white bg-brand-600 shadow-md"
            style={{ left: `${draftPin.x * 100}%`, top: `${draftPin.y * 100}%` }}
            aria-hidden
          />
          {phone ? (
            <Sheet open onClose={onCancelDraft} title="Comment on this spot">
              <PinComposer onCancel={onCancelDraft} onSubmit={onSubmitDraft} />
            </Sheet>
          ) : (
            <div
              className="absolute z-10 w-64 rounded-lg border border-line bg-white p-2 shadow-xl"
              style={{
                left: `${draftPin.x * 100}%`,
                top: `${draftPin.y * 100}%`,
                transform: `translate(${draftPin.x > 0.6 ? "-100%" : "12px"}, ${draftPin.y > 0.7 ? "calc(-100% - 12px)" : "12px"})`,
              }}
            >
              <PinComposer onCancel={onCancelDraft} onSubmit={onSubmitDraft} />
            </div>
          )}
        </>
      )}
    </div>
  );
}

function PinComposer({ onCancel, onSubmit }: { onCancel: () => void; onSubmit: (text: string) => Promise<boolean> }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        if (!text.trim()) return;
        setBusy(true);
        await onSubmit(text.trim());
        setBusy(false);
      }}
      className="space-y-2"
    >
      <Textarea autoFocus rows={2} placeholder="What needs attention here?" value={text} onChange={(e) => setText(e.target.value)} aria-label="Pin comment" />
      <div className="flex justify-end gap-2">
        <Button size="sm" variant="secondary" onClick={onCancel}>
          Cancel
        </Button>
        <Button size="sm" type="submit" loading={busy} disabled={!text.trim()}>
          Pin comment
        </Button>
      </div>
    </form>
  );
}

function CommentComposer({ onSubmit }: { onSubmit: (text: string) => Promise<boolean> }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="flex items-end gap-2 border-t border-line p-3"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!text.trim()) return;
        setBusy(true);
        if (await onSubmit(text.trim())) setText("");
        setBusy(false);
      }}
    >
      <Textarea
        rows={1}
        className="min-h-9 flex-1 resize-none"
        placeholder="Add a comment on this version"
        aria-label="Comment"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) e.currentTarget.form?.requestSubmit();
        }}
      />
      <Button type="submit" size="sm" loading={busy} disabled={!text.trim()}>
        Send
      </Button>
    </form>
  );
}

function ReviewDialog({
  review,
  drawingName,
  base,
  onClose,
  onSaved,
}: {
  review: { version: DrawingVersion; status: "approved" | "rejected" };
  drawingName: string;
  base: string;
  onClose: () => void;
  onSaved: (d: DrawingDetail) => Promise<void>;
}) {
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const approving = review.status === "approved";
  return (
    <Dialog
      open
      onClose={onClose}
      title={`${approving ? "Approve" : "Reject"} V${review.version.version}?`}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant={approving ? "primary" : "danger"}
            loading={busy}
            onClick={async () => {
              setBusy(true);
              try {
                const saved = await api<DrawingDetail>(`${base}/versions/${review.version.id}/review`, {
                  method: "POST",
                  body: { status: review.status, note: note.trim() || null },
                });
                await onSaved(saved);
                toast.success(`V${review.version.version} ${approving ? "approved" : "rejected"}`);
                onClose();
              } catch (e) {
                toast.error((e as Error).message);
              } finally {
                setBusy(false);
              }
            }}
          >
            {approving ? "Approve" : "Reject"}
          </Button>
        </>
      }
    >
      <p>
        {approving ? "The site team will see this version as approved to build from." : "The uploader will see this version as rejected."}{" "}
        <span className="text-text">{drawingName}</span>
      </p>
      <Field label={approving ? "Note (optional)" : "Reason (optional)"} className="mt-3 text-text">
        {(p) => <Textarea {...p} rows={2} value={note} onChange={(e) => setNote(e.target.value)} />}
      </Field>
    </Dialog>
  );
}

function EditDrawingDialog({
  drawing,
  base,
  onClose,
  onSaved,
  invalidate,
}: {
  drawing: DrawingDetail;
  base: string;
  onClose: () => void;
  onSaved: (d: DrawingDetail) => void;
  invalidate: () => Promise<unknown>;
}) {
  const [name, setName] = useState(drawing.name);
  const [category, setCategory] = useState(drawing.category);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <Dialog
      open
      onClose={onClose}
      title="Edit drawing"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            loading={busy}
            onClick={async () => {
              if (name.trim().length < 2) return setError("Enter a drawing name");
              setBusy(true);
              try {
                const saved = await api<DrawingDetail>(base, { method: "PATCH", body: { name: name.trim(), category } });
                onSaved(saved);
                await invalidate();
                toast.success("Drawing updated");
                onClose();
              } catch (e) {
                toast.error((e as Error).message);
              } finally {
                setBusy(false);
              }
            }}
          >
            Save
          </Button>
        </>
      }
    >
      <div className="space-y-4 text-text">
        <Field label="Drawing name" required error={error ?? undefined}>
          {(p) => <Input {...p} autoFocus value={name} onChange={(e) => setName(e.target.value)} />}
        </Field>
        <Field label="Category">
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
      </div>
    </Dialog>
  );
}
