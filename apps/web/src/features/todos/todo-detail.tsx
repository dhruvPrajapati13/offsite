"use client";

import { useState } from "react";
import { toast } from "sonner";
import { CalendarDays, CheckCircle2, Circle, Pencil, Trash2, User } from "lucide-react";
import { PRIORITY_LABELS } from "@offsite/shared";
import { api, ApiError } from "@/lib/api";
import { useCompany, useCompanyId, usePermission } from "@/lib/company";
import { formatDate } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/form";
import { ConfirmDialog, Drawer } from "@/components/ui/overlay";
import { Avatar, Badge, ErrorState, Spinner } from "@/components/ui/misc";
import { AttachmentList, AttachmentPicker, type FileDto } from "@/features/site/attachments";
import { priorityTone, todosBase, useInvalidateTodos, useTodo, type TodoDetail } from "./api";
import { TodoFormDrawer } from "./todo-form";

const timeFmt = new Intl.DateTimeFormat("en-IN", { day: "2-digit", month: "short", hour: "numeric", minute: "2-digit" });

/** Side panel with a to-do's details, attachments and comment thread. */
export function TodoDetailDrawer({ projectId, todoId, onClose }: { projectId: string; todoId: string | null; onClose: () => void }) {
  const todo = useTodo(projectId, todoId);
  return (
    <Drawer open={!!todoId} onClose={onClose} title={todo.data?.title ?? "To-do"} width="max-w-xl">
      {todo.isLoading ? (
        <Spinner label="Loading to-do" />
      ) : todo.error || !todo.data ? (
        <ErrorState error={todo.error} onRetry={() => todo.refetch()} />
      ) : (
        <TodoBody projectId={projectId} todo={todo.data} onClose={onClose} />
      )}
    </Drawer>
  );
}

function TodoBody({ projectId, todo, onClose }: { projectId: string; todo: TodoDetail; onClose: () => void }) {
  const companyId = useCompanyId();
  const company = useCompany();
  const canEdit = usePermission("project", "edit");
  const canDelete = usePermission("project", "delete");
  const invalidate = useInvalidateTodos(projectId);
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [busy, setBusy] = useState(false);
  const base = `${todosBase(companyId, projectId)}/${todo.id}`;
  const canToggle = canEdit || todo.assignee?.id === company?.memberId;

  async function toggle() {
    setBusy(true);
    try {
      await api(`${base}/status`, { method: "PATCH", body: { status: todo.status === "open" ? "done" : "open" } });
      await invalidate();
      toast.success(todo.status === "open" ? "Marked done" : "Reopened");
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    setBusy(true);
    try {
      await api(base, { method: "DELETE" });
      await invalidate();
      toast.success("To-do deleted");
      setDeleting(false);
      onClose();
    } catch (e) {
      toast.error(e instanceof ApiError && e.status === 403 ? "Only the creator or someone who can delete in projects can remove this" : (e as Error).message);
      setDeleting(false);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone={todo.status === "done" ? "green" : "blue"}>{todo.status === "done" ? "Done" : "Open"}</Badge>
        <Badge tone={priorityTone[todo.priority]}>{PRIORITY_LABELS[todo.priority]} priority</Badge>
        {todo.overdue && <Badge tone="red">Overdue</Badge>}
        <div className="ml-auto flex gap-2">
          {canToggle && (
            <Button variant="secondary" size="sm" onClick={toggle} loading={busy}>
              {todo.status === "open" ? <CheckCircle2 className="h-3.5 w-3.5" /> : <Circle className="h-3.5 w-3.5" />}
              {todo.status === "open" ? "Mark done" : "Reopen"}
            </Button>
          )}
          {canEdit && (
            <Button variant="secondary" size="sm" onClick={() => setEditing(true)}>
              <Pencil className="h-3.5 w-3.5" /> Edit
            </Button>
          )}
          {(canEdit || canDelete) && (
            <Button variant="outline-danger" size="sm" onClick={() => setDeleting(true)} aria-label="Delete to-do">
              <Trash2 className="h-3.5 w-3.5" />
            </Button>
          )}
        </div>
      </div>

      <dl className="grid grid-cols-2 gap-3 text-sm">
        <div>
          <dt className="flex items-center gap-1.5 text-xs text-muted">
            <User className="h-3.5 w-3.5" /> Assigned to
          </dt>
          <dd className="mt-0.5">{todo.assignee?.name ?? "Unassigned"}</dd>
        </div>
        <div>
          <dt className="flex items-center gap-1.5 text-xs text-muted">
            <CalendarDays className="h-3.5 w-3.5" /> Due
          </dt>
          <dd className={todo.overdue ? "mt-0.5 font-medium text-red-700" : "mt-0.5"}>{formatDate(todo.dueDate)}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted">Created by</dt>
          <dd className="mt-0.5">
            {todo.createdByName ?? "—"} · {formatDate(todo.createdAt)}
          </dd>
        </div>
        {todo.status === "done" && (
          <div>
            <dt className="text-xs text-muted">Completed by</dt>
            <dd className="mt-0.5">
              {todo.completedByName ?? "—"} · {formatDate(todo.completedAt)}
            </dd>
          </div>
        )}
      </dl>

      {todo.description && <p className="whitespace-pre-wrap text-sm text-text">{todo.description}</p>}
      {todo.attachments.length > 0 && <AttachmentList files={todo.attachments} />}

      <section className="border-t border-line pt-5">
        <h3 className="text-sm font-semibold">Comments {todo.comments.length > 0 && <span className="text-muted">({todo.comments.length})</span>}</h3>
        <ul className="mt-3 space-y-4">
          {todo.comments.map((c) => (
            <li key={c.id} className="flex gap-3">
              <Avatar name={c.authorName} size="sm" color={c.isMine ? "#0f766e" : "#334155"} />
              <div className="min-w-0 flex-1">
                <p className="text-xs text-muted">
                  <span className="font-medium text-text">{c.authorName}</span> · {timeFmt.format(new Date(c.createdAt))}
                </p>
                {c.body && <p className="mt-0.5 whitespace-pre-wrap text-sm">{c.body}</p>}
                {c.attachments.length > 0 && (
                  <div className="mt-2">
                    <AttachmentList files={c.attachments} size="sm" />
                  </div>
                )}
              </div>
            </li>
          ))}
          {!todo.comments.length && <li className="text-sm text-muted">No comments yet.</li>}
        </ul>
        <CommentComposer projectId={projectId} todoId={todo.id} />
      </section>

      <TodoFormDrawer open={editing} onClose={() => setEditing(false)} projectId={projectId} todo={todo} />
      <ConfirmDialog
        open={deleting}
        onClose={() => setDeleting(false)}
        onConfirm={remove}
        loading={busy}
        danger
        title="Delete to-do?"
        confirmLabel="Delete"
        message={<><strong className="text-text">{todo.title}</strong> and its comments will be removed.</>}
      />
    </div>
  );
}

function CommentComposer({ projectId, todoId }: { projectId: string; todoId: string }) {
  const companyId = useCompanyId();
  const invalidate = useInvalidateTodos(projectId);
  const [body, setBody] = useState("");
  const [files, setFiles] = useState<FileDto[]>([]);
  const [sending, setSending] = useState(false);
  const empty = !body.trim() && !files.length;

  async function send(e: React.FormEvent) {
    e.preventDefault();
    if (empty) return;
    setSending(true);
    try {
      await api(`${todosBase(companyId, projectId)}/${todoId}/comments`, {
        method: "POST",
        body: { body: body.trim(), attachmentIds: files.map((f) => f.id) },
      });
      setBody("");
      setFiles([]);
      await invalidate();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setSending(false);
    }
  }

  return (
    <form onSubmit={send} className="mt-4 space-y-2 rounded-lg border border-line bg-surface/50 p-3">
      <Textarea
        aria-label="Write a comment"
        placeholder="Write a comment…"
        rows={2}
        value={body}
        onChange={(e) => setBody(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) send(e);
        }}
      />
      <div className="flex flex-wrap items-end justify-between gap-2">
        <AttachmentPicker companyId={companyId} projectId={projectId} value={files} onChange={setFiles} label="Photo" max={5} />
        <Button type="submit" size="sm" loading={sending} disabled={empty}>
          Comment
        </Button>
      </div>
    </form>
  );
}
