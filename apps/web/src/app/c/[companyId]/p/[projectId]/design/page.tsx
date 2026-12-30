"use client";

import { useParams } from "next/navigation";
import { useMemo, useState } from "react";
import { File as FileIcon, FileText, Layers, MessageSquare, Upload } from "lucide-react";
import { DRAWING_CATEGORIES, DRAWING_CATEGORY_LABELS } from "@offsite/shared";
import { usePermission } from "@/lib/company";
import { formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Badge, Card, EmptyState, ErrorState, Spinner } from "@/components/ui/misc";
import { reviewLabel, reviewTone, useDrawings, type DrawingListItem } from "@/features/drawings/api";
import { DrawingUploadDrawer } from "@/features/drawings/upload-drawer";
import { DrawingViewer } from "@/features/drawings/lazy";

const categoryLabel = (c: string) => DRAWING_CATEGORY_LABELS[c as keyof typeof DRAWING_CATEGORY_LABELS] ?? c;

export default function DesignPage() {
  const { projectId } = useParams<{ projectId: string }>();
  const canEdit = usePermission("project", "edit");
  const drawings = useDrawings(projectId);
  const [category, setCategory] = useState<string>("all");
  const [uploading, setUploading] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);

  const counts = useMemo(() => {
    const m = new Map<string, number>();
    for (const d of drawings.data ?? []) m.set(d.category, (m.get(d.category) ?? 0) + 1);
    return m;
  }, [drawings.data]);
  const visible = (drawings.data ?? []).filter((d) => category === "all" || d.category === category);
  const pending = (drawings.data ?? []).filter((d) => d.latest.status === "pending").length;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Drawing category">
          <Chip active={category === "all"} onClick={() => setCategory("all")} count={drawings.data?.length ?? 0}>
            All
          </Chip>
          {DRAWING_CATEGORIES.filter((c) => counts.has(c)).map((c) => (
            <Chip key={c} active={category === c} onClick={() => setCategory(c)} count={counts.get(c)!}>
              {categoryLabel(c)}
            </Chip>
          ))}
        </div>
        <div className="flex items-center gap-3 phone:w-full phone:flex-wrap phone:gap-2 phone:[&>button]:grow">
          {pending > 0 && <span className="text-xs text-amber-700">{pending} awaiting review</span>}
          {canEdit && (
            <Button onClick={() => setUploading(true)}>
              <Upload className="h-4 w-4" /> Upload drawing
            </Button>
          )}
        </div>
      </div>

      {drawings.isLoading ? (
        <Spinner label="Loading drawings" />
      ) : drawings.error ? (
        <ErrorState error={drawings.error} onRetry={() => drawings.refetch()} />
      ) : !visible.length ? (
        <Card>
          <EmptyState
            icon={<Layers className="h-5 w-5" />}
            title={drawings.data?.length ? "No drawings in this category" : "No drawings yet"}
            action={
              canEdit &&
              !drawings.data?.length && (
                <Button onClick={() => setUploading(true)}>
                  <Upload className="h-4 w-4" /> Upload drawing
                </Button>
              )
            }
          >
            Upload plans, sections and details. Each new upload becomes a numbered version that can be approved and pinned with comments.
          </EmptyState>
        </Card>
      ) : (
        <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
          {visible.map((d) => (
            <li key={d.id}>
              <DrawingCard d={d} onOpen={() => setOpenId(d.id)} />
            </li>
          ))}
        </ul>
      )}

      <DrawingUploadDrawer
        open={uploading}
        onClose={() => setUploading(false)}
        projectId={projectId}
        defaultCategory={category}
        onSaved={(saved) => setOpenId(saved.id)}
      />
      {(!drawings.isLoading || openId) && <DrawingViewer projectId={projectId} drawingId={openId} onClose={() => setOpenId(null)} />}
    </div>
  );
}

function Chip({ active, onClick, count, children }: { active: boolean; onClick: () => void; count: number; children: React.ReactNode }) {
  return (
    <button
      role="tab"
      aria-selected={active}
      onClick={onClick}
      className={cn(
        "rounded-full border px-3 py-1 text-xs font-medium phone:py-2 phone:text-[13px]",
        active ? "border-brand-600 bg-brand-600 text-white" : "border-line bg-white text-muted hover:text-text",
      )}
    >
      {children} <span className={cn("num", active ? "text-white/80" : "text-muted/80")}>{count}</span>
    </button>
  );
}

function DrawingCard({ d, onOpen }: { d: DrawingListItem; onOpen: () => void }) {
  const file = d.latest.file;
  const isImage = !!file?.mimeType.startsWith("image/");
  return (
    <button
      onClick={onOpen}
      className="group block w-full overflow-hidden rounded-xl border border-line bg-white text-left shadow-xs transition-shadow hover:shadow-md focus-visible:ring-2 focus-visible:ring-brand-500"
    >
      <div className="flex aspect-[4/3] items-center justify-center overflow-hidden border-b border-line bg-surface">
        {isImage ? (
          <img src={file!.url} alt="" className="h-full w-full object-contain transition-transform group-hover:scale-[1.02]" />
        ) : file?.mimeType === "application/pdf" ? (
          <FileText className="h-10 w-10 text-red-500" />
        ) : (
          <FileIcon className="h-10 w-10 text-muted" />
        )}
      </div>
      <div className="space-y-2 p-3">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold">{d.name}</p>
            <p className="text-xs text-muted">
              {categoryLabel(d.category)} · updated {formatDate(d.updatedAt)}
            </p>
          </div>
          <span className="num shrink-0 rounded-md bg-slate-100 px-1.5 py-0.5 text-xs font-semibold text-slate-700">V{d.latest.version}</span>
        </div>
        <div className="flex items-center justify-between">
          <Badge tone={reviewTone[d.latest.status]}>{reviewLabel[d.latest.status]}</Badge>
          {d.latest.openComments > 0 && (
            <span className="flex items-center gap-1 text-xs text-muted" title="Open comments on the latest version">
              <MessageSquare className="h-3.5 w-3.5" /> {d.latest.openComments}
            </span>
          )}
        </div>
      </div>
    </button>
  );
}
