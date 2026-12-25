"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Lock, MessageSquare, Paperclip, Repeat } from "lucide-react";
import { PRIORITY_LABELS, repeatText } from "@offsite/shared";
import { api } from "@/lib/api";
import { useCompanyId } from "@/lib/company";
import { formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Avatar, Badge } from "@/components/ui/misc";
import { clock, priorityTone, todosBase, useInvalidateTodos, type Todo } from "./api";

export function TodoRow({ projectId, todo: t, onOpen, short }: { projectId: string; todo: Todo; onOpen: () => void; short?: boolean }) {
  const companyId = useCompanyId();
  const invalidate = useInvalidateTodos(projectId);
  const [busy, setBusy] = useState(false);

  async function toggle() {
    setBusy(true);
    try {
      await api(`${todosBase(companyId, projectId)}/${t.id}/status`, { method: "PATCH", body: { status: t.status === "open" ? "done" : "open" } });
      await invalidate();
      toast.success(t.status === "open" ? `“${t.title}” done` : "Reopened");
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <li className="flex items-center gap-3 px-4 py-3 hover:bg-surface/70">
      <input
        type="checkbox"
        className="h-4 w-4 shrink-0 rounded border-line accent-brand-600 disabled:cursor-not-allowed"
        checked={t.status === "done"}
        disabled={!t.canToggle || busy}
        onChange={toggle}
        aria-label={t.status === "open" ? `Mark “${t.title}” done` : `Reopen “${t.title}”`}
        title={t.canToggle ? undefined : "Only the assignee or a project editor can change this"}
      />
      <button onClick={onOpen} className="min-w-0 flex-1 text-left">
        <span className={cn("flex items-center gap-1.5 text-sm font-medium", t.status === "done" && "text-muted line-through")}>
          {t.isPrivate && <Lock className="h-3.5 w-3.5 shrink-0 text-muted" aria-label="Private" />}
          <span className="truncate">{t.title}</span>
        </span>
        <span className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
          {t.dueDate && (
            <span className={cn(t.overdue && "font-medium text-red-700")}>
              {t.overdue ? "Overdue · " : "Due "}
              {formatDate(t.dueDate)}
              {t.dueTime && `, ${clock(t.dueTime)}`}
            </span>
          )}
          {t.repeat && (
            <span className="inline-flex items-center gap-1">
              <Repeat className="h-3 w-3" aria-hidden /> {repeatText(t.repeat)}
            </span>
          )}
          {t.type && <span>{t.type.name}</span>}
          {t.task && !short && <span className="max-w-48 truncate">{t.task.name}</span>}
          {t.commentCount > 0 && (
            <span className="inline-flex items-center gap-1">
              <MessageSquare className="h-3 w-3" aria-label="Comments" /> {t.commentCount}
            </span>
          )}
          {t.attachments.length > 0 && (
            <span className="inline-flex items-center gap-1">
              <Paperclip className="h-3 w-3" aria-label="Files" /> {t.attachments.length}
            </span>
          )}
          <span className={short ? undefined : "md:hidden"}>{t.assignee?.name ?? "Unassigned"}</span>
        </span>
      </button>
      {!short && (
        <>
          <Badge tone={priorityTone[t.priority]} className="hidden sm:inline-flex">
            {PRIORITY_LABELS[t.priority]}
          </Badge>
          <span className="hidden w-40 items-center gap-2 md:flex">
            {t.assignee ? (
              <>
                <Avatar name={t.assignee.name} size="sm" color="#334155" />
                <span className="truncate text-sm">{t.assignee.name}</span>
              </>
            ) : (
              <span className="text-sm text-muted">Unassigned</span>
            )}
          </span>
        </>
      )}
    </li>
  );
}
