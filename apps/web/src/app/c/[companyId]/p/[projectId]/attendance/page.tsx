"use client";

import { useParams } from "next/navigation";
import { useState } from "react";
import { UserPlus } from "lucide-react";
import { usePermission } from "@/lib/company";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { RequirePermission } from "@/components/common/guard";
import { useProjectWorkers, type Worker } from "@/features/attendance/api";
import { DailyAttendance } from "@/features/attendance/daily";
import { AttendanceSummaryView } from "@/features/attendance/summary";
import { AddWorkersDrawer, EditWorkerDrawer } from "@/features/attendance/workers-drawer";

export default function AttendancePage() {
  return (
    <RequirePermission module="teamSchedule">
      <Attendance />
    </RequirePermission>
  );
}

function Attendance() {
  const { projectId } = useParams<{ projectId: string }>();
  const canMark = usePermission("teamSchedule", "create");
  const canManage = usePermission("teamSchedule", "edit");
  const [view, setView] = useState<"daily" | "summary">("daily");
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<Worker | null>(null);
  const workers = useProjectWorkers(projectId);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-lg bg-white p-1 text-sm shadow-xs ring-1 ring-line" role="tablist" aria-label="Attendance view">
          {(["daily", "summary"] as const).map((v) => (
            <button
              key={v}
              role="tab"
              aria-selected={view === v}
              onClick={() => setView(v)}
              className={cn("rounded-md px-3 py-1.5", view === v ? "bg-brand-50 font-medium text-brand-700" : "text-muted hover:text-text")}
            >
              {v === "daily" ? "Daily" : "Summary"}
            </button>
          ))}
        </div>
        {canMark && (
          <Button onClick={() => setAdding(true)}>
            <UserPlus className="h-4 w-4" /> Add workers
          </Button>
        )}
      </div>

      {view === "daily" ? (
        <DailyAttendance
          projectId={projectId}
          canMark={canMark}
          canManage={canManage}
          onAddWorkers={() => setAdding(true)}
          onEditWorker={setEditing}
        />
      ) : (
        <AttendanceSummaryView projectId={projectId} />
      )}

      <p className="text-xs text-muted">
        Labour attendance is tracked by name. Site staff check-ins come with Team Schedule.
      </p>

      <AddWorkersDrawer open={adding} onClose={() => setAdding(false)} projectId={projectId} onProject={workers.data ?? []} canCreate={canMark} />
      <EditWorkerDrawer worker={editing} onClose={() => setEditing(null)} />
    </div>
  );
}
