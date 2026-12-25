"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { api, ApiError } from "@/lib/api";
import { useCompanyId, usePermission } from "@/lib/company";
import { formatDate } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Checkbox, Input } from "@/components/ui/form";
import { ConfirmDialog, Drawer } from "@/components/ui/overlay";
import { Badge, ErrorState, RowMenu, Spinner } from "@/components/ui/misc";
import { tasksBase, useBaselines, useInvalidateTasks, type Baseline, type ReplanPreview } from "./api";

const STEPS = [
  { key: "saveBaseline", label: "Save the current plan as a new baseline", description: "Keeps today’s planned dates, so you can see how far the work has slipped from them." },
  { key: "pushActuals", label: "Use actual dates as planned dates", description: "Ongoing tasks: the start. Completed tasks: start and end. Tasks not started stay as they are." },
  { key: "byDependencies", label: "Move tasks by what they wait for", description: "Tasks not started yet move to the first day their links allow, keeping their working days. Weekly offs and holidays are skipped." },
] as const;
type Steps = Record<(typeof STEPS)[number]["key"], boolean>;

/** Recalculates the schedule: pick the steps, check what would move, then apply exactly that. */
export function ReplanDrawer({ projectId, onClose }: { projectId: string; onClose: () => void }) {
  const companyId = useCompanyId();
  const invalidate = useInvalidateTasks(projectId);
  const [steps, setSteps] = useState<Steps>({ saveBaseline: true, pushActuals: true, byDependencies: true });
  const [preview, setPreview] = useState<{ data?: ReplanPreview; error?: unknown }>({});
  const [round, setRound] = useState(0);
  const [busy, setBusy] = useState(false);
  const base = tasksBase(companyId, projectId);
  const moves = steps.pushActuals || steps.byDependencies;

  useEffect(() => {
    if (!moves) return;
    let live = true;
    api<ReplanPreview>(`${base}/replan/preview`, { method: "POST", body: steps }).then(
      (data) => live && setPreview({ data }),
      (error: unknown) => live && setPreview({ error }),
    );
    return () => {
      live = false;
    };
  }, [base, steps, moves, round]);

  const changes = moves ? preview.data?.changes : [];

  async function apply() {
    if (!changes) return;
    setBusy(true);
    try {
      const res = await api<{ moved: number }>(`${base}/replan`, { method: "POST", body: { ...steps, expected: changes.map((c) => ({ id: c.id, ...c.to })) } });
      await invalidate();
      toast.success(res.moved ? `${res.moved} ${res.moved === 1 ? "task" : "tasks"} moved` : "Baseline saved");
      onClose();
    } catch (e) {
      toast.error((e as Error).message);
      if (e instanceof ApiError && e.status === 409) setRound((n) => n + 1);
    } finally {
      setBusy(false);
    }
  }

  const nothing = !steps.saveBaseline && !changes?.length;
  return (
    <Drawer
      open
      onClose={onClose}
      title="Replan"
      description="Nothing changes until you apply it."
      width="max-w-2xl"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={apply} loading={busy} disabled={!changes || nothing}>
            {changes?.length ? `Move ${changes.length} ${changes.length === 1 ? "task" : "tasks"}` : steps.saveBaseline ? "Save baseline" : "Apply"}
          </Button>
        </>
      }
    >
      <div className="space-y-6">
        <div className="space-y-3">
          {STEPS.map((s) => (
            <div key={s.key} className="rounded-lg border border-line p-3">
              <Checkbox
                label={s.label}
                description={s.description}
                checked={steps[s.key]}
                onChange={(e) => {
                  setPreview({});
                  setSteps((v) => ({ ...v, [s.key]: e.target.checked }));
                }}
              />
            </div>
          ))}
        </div>

        <section>
          <h3 className="text-sm font-semibold">What moves</h3>
          {!moves ? (
            <p className="mt-2 text-sm text-muted">No dates move.</p>
          ) : preview.error ? (
            <ErrorState error={preview.error} onRetry={() => { setPreview({}); setRound((n) => n + 1); }} />
          ) : !preview.data ? (
            <Spinner label="Working out the dates" />
          ) : !preview.data.changes.length ? (
            <p className="mt-2 text-sm text-muted">The schedule already fits. No task needs to move.</p>
          ) : (
            <>
              <ul className="mt-3 divide-y divide-line rounded-lg border border-line">
                {preview.data.changes.map((c) => (
                  <li key={c.id} className="flex flex-col gap-1 px-3 py-2.5 text-sm sm:flex-row sm:items-center sm:justify-between sm:gap-4">
                    <span className="min-w-0">
                      <span className="block truncate font-medium">{c.name}</span>
                      {c.group && <span className="block truncate text-xs text-muted">{c.group}</span>}
                    </span>
                    <span className="num shrink-0 text-xs sm:text-right">
                      <span className="block text-muted line-through">{span(c.from)}</span>
                      <span className="block font-medium">{span(c.to)}</span>
                    </span>
                  </li>
                ))}
              </ul>
              {preview.data.projectEnd.from !== preview.data.projectEnd.to && (
                <p className="mt-3 text-sm">
                  The last task ends on <strong>{formatDate(preview.data.projectEnd.to)}</strong> instead of {formatDate(preview.data.projectEnd.from)}.
                </p>
              )}
            </>
          )}
        </section>

        <Baselines projectId={projectId} />
      </div>
    </Drawer>
  );
}

const span = (s: { startDate: string; endDate: string }) => `${formatDate(s.startDate)} – ${formatDate(s.endDate)}`;

function Baselines({ projectId }: { projectId: string }) {
  const companyId = useCompanyId();
  const canDelete = usePermission("project", "delete");
  const invalidate = useInvalidateTasks(projectId);
  const list = useBaselines(projectId, true);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState<Baseline | null>(null);
  const base = `${tasksBase(companyId, projectId)}/baselines`;

  async function run(work: () => Promise<unknown>, done: string) {
    setBusy(true);
    try {
      await work();
      await invalidate();
      toast.success(done);
      setName("");
      setRemoving(null);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="border-t border-line pt-5">
      <h3 className="text-sm font-semibold">Baselines</h3>
      <p className="mt-1 text-xs text-muted">Tasks are compared with the one in use.</p>
      {!!list.data?.length && (
        <ul className="mt-3 divide-y divide-line rounded-lg border border-line">
          {list.data.map((b) => (
            <li key={b.id} className="flex items-center gap-3 px-3 py-2 text-sm">
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium">{b.name}</span>
                <span className="block text-xs text-muted">
                  {formatDate(b.createdAt)} · {b.tasks} tasks{b.createdByName ? ` · ${b.createdByName}` : ""}
                </span>
              </span>
              {b.isPrimary && <Badge tone="green">In use</Badge>}
              <RowMenu
                label={`Actions for ${b.name}`}
                items={[
                  { label: "Compare with this one", hidden: b.isPrimary, onClick: () => run(() => api(`${base}/${b.id}/primary`, { method: "POST" }), "Baseline changed") },
                  { label: "Delete", danger: true, hidden: !canDelete, onClick: () => setRemoving(b) },
                ]}
              />
            </li>
          ))}
        </ul>
      )}
      <form
        className="mt-3 flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void run(() => api(base, { method: "POST", body: { name } }), "Baseline saved");
        }}
      >
        <Input aria-label="Baseline name" placeholder="Name (optional)" value={name} onChange={(e) => setName(e.target.value)} />
        <Button type="submit" variant="secondary" loading={busy} className="shrink-0">
          Save plan as baseline
        </Button>
      </form>
      <ConfirmDialog
        open={!!removing}
        onClose={() => setRemoving(null)}
        onConfirm={() => run(() => api(`${base}/${removing!.id}`, { method: "DELETE" }), "Baseline deleted")}
        loading={busy}
        danger
        title="Delete baseline?"
        confirmLabel="Delete"
        message={<><strong className="text-text">{removing?.name}</strong> will be removed. The schedule itself doesn’t change.</>}
      />
    </section>
  );
}
