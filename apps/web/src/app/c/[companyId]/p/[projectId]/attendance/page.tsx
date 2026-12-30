"use client";

import { useParams } from "next/navigation";
import { useState } from "react";
import { UserPlus } from "lucide-react";
import { usePermission } from "@/lib/company";
import { segItem, segTrack } from "@/components/ui/misc";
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
      <div className="flex flex-wrap items-center justify-between gap-3 phone:gap-2 phone:*:grow">
        <div className={segTrack} role="tablist" aria-label="Attendance view">
          {(["daily", "summary"] as const).map((v) => (
            <button
              key={v}
              role="tab"
              aria-selected={view === v}
              onClick={() => setView(v)}
              className={segItem(view === v)}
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
