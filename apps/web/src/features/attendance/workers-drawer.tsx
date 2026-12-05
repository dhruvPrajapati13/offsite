"use client";

import { useMemo, useState } from "react";
import { toast } from "sonner";
import { Search } from "lucide-react";
import { api } from "@/lib/api";
import { useCompanyId } from "@/lib/company";
import { formatINR } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Checkbox, Input } from "@/components/ui/form";
import { Drawer } from "@/components/ui/overlay";
import { EmptyState, Spinner } from "@/components/ui/misc";
import { useCompanyWorkers, useInvalidateAttendance, type Worker } from "./api";
import { WorkerForm } from "./worker-form";

/** Add existing company workers to the project, or create a new one (added to the project). */
export function AddWorkersDrawer({
  open,
  onClose,
  projectId,
  onProject,
  canCreate,
}: {
  open: boolean;
  onClose: () => void;
  projectId: string;
  onProject: Worker[];
  canCreate: boolean;
}) {
  if (!open) return null;
  return <AddWorkers onClose={onClose} projectId={projectId} onProject={onProject} canCreate={canCreate} />;
}

function AddWorkers({ onClose, projectId, onProject, canCreate }: { onClose: () => void; projectId: string; onProject: Worker[]; canCreate: boolean }) {
  const companyId = useCompanyId();
  const invalidate = useInvalidateAttendance();
  const workers = useCompanyWorkers(true);
  const [tab, setTab] = useState<"existing" | "new" | null>(null);
  const [search, setSearch] = useState("");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);

  const onProjectIds = useMemo(() => new Set(onProject.map((w) => w.id)), [onProject]);
  const available = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (workers.data ?? []).filter(
      (w) =>
        !onProjectIds.has(w.id) &&
        (!q || w.name.toLowerCase().includes(q) || w.trade?.toLowerCase().includes(q) || w.contractor?.name.toLowerCase().includes(q)),
    );
  }, [workers.data, onProjectIds, search]);

  // Until the user picks a tab, open "New worker" when there's nobody else to pick.
  const hasOthers = workers.data?.some((w) => !onProjectIds.has(w.id)) ?? true;
  const showTab = tab ?? (workers.isSuccess && !hasOthers ? "new" : "existing");

  async function addPicked() {
    setBusy(true);
    try {
      await api(`/companies/${companyId}/projects/${projectId}/workers`, { method: "POST", body: { workerIds: [...picked] } });
      await invalidate();
      toast.success(picked.size === 1 ? "Worker added" : `${picked.size} workers added`);
      onClose();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const toggle = (id: string) =>
    setPicked((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <Drawer
      open
      onClose={onClose}
      title="Add workers"
      description="Labour is tracked by name. Pick people already on your books or add someone new."
      width="max-w-lg"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          {showTab === "existing" ? (
            <Button onClick={addPicked} loading={busy} disabled={!picked.size}>
              Add {picked.size || ""} to project
            </Button>
          ) : (
            canCreate && (
              <Button type="submit" form="new-worker-form" loading={busy}>
                Add worker
              </Button>
            )
          )}
        </>
      }
    >
      <div className="mb-5 inline-flex rounded-lg bg-surface p-1 text-sm" role="tablist">
        {(["existing", "new"] as const).map((t) => (
          <button
            key={t}
            role="tab"
            aria-selected={showTab === t}
            onClick={() => setTab(t)}
            className={cn("rounded-md px-3 py-1.5", showTab === t ? "bg-white font-medium shadow-xs" : "text-muted hover:text-text")}
          >
            {t === "existing" ? "Existing workers" : "New worker"}
          </button>
        ))}
      </div>

      {showTab === "existing" ? (
        workers.isLoading ? (
          <Spinner label="Loading workers" />
        ) : (
          <div className="space-y-3">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-muted" />
              <Input className="pl-9" placeholder="Search by name, trade or contractor" value={search} onChange={(e) => setSearch(e.target.value)} />
            </div>
            {available.length ? (
              <ul className="divide-y divide-line rounded-lg border border-line">
                {available.map((w) => (
                  <li key={w.id} className="px-3 py-2.5">
                    <Checkbox
                      checked={picked.has(w.id)}
                      onChange={() => toggle(w.id)}
                      label={w.name}
                      description={[w.trade, w.contractor?.name ?? "Direct", `${formatINR(w.dailyWage)}/day`].filter(Boolean).join(" · ")}
                    />
                  </li>
                ))}
              </ul>
            ) : (
              <EmptyState title="No other workers">Everyone on your books is already on this project. Add a new worker instead.</EmptyState>
            )}
          </div>
        )
      ) : canCreate ? (
        <WorkerForm formId="new-worker-form" projectId={projectId} onSaved={onClose} onSubmittingChange={setBusy} />
      ) : (
        <p className="text-sm text-muted">Your role can’t add new workers.</p>
      )}
    </Drawer>
  );
}

export function EditWorkerDrawer({ worker, onClose }: { worker: Worker | null; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  if (!worker) return null;
  return (
    <Drawer
      open
      onClose={onClose}
      title="Edit worker"
      description={`Wage changes apply to attendance saved from now on. ${worker.name} is shared across projects.`}
      width="max-w-lg"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="edit-worker-form" loading={busy}>
            Save changes
          </Button>
        </>
      }
    >
      <WorkerForm key={worker.id} formId="edit-worker-form" worker={worker} onSaved={onClose} onSubmittingChange={setBusy} />
    </Drawer>
  );
}
