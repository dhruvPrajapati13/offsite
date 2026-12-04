"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { CalendarRange, IndianRupee, MapPin, Users } from "lucide-react";
import { PROJECT_CATEGORY_LABELS, PROJECT_STAGE_LABELS } from "@offsite/shared";
import { formatDate, formatINR } from "@/lib/format";
import { Avatar, Card, ProgressBar } from "@/components/ui/misc";
import { ComingSoon } from "@/components/common/coming-soon";
import { useProject } from "@/features/projects/api";

function daysBetween(a: string, b: Date) {
  return Math.round((new Date(`${a}T00:00:00`).getTime() - b.getTime()) / 86_400_000);
}

export default function ProjectOverview() {
  const { companyId, projectId } = useParams<{ companyId: string; projectId: string }>();
  const { data: p } = useProject(projectId);
  if (!p) return null;

  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const daysLeft = p.endDate ? daysBetween(p.endDate, today) : null;

  return (
    <div className="grid gap-5 xl:grid-cols-3">
      <div className="space-y-5 xl:col-span-2">
        <div className="grid gap-3 sm:grid-cols-3">
          <Stat label="Progress" icon={<CalendarRange className="h-4 w-4" />}>
            <ProgressBar value={p.progress} />
          </Stat>
          <Stat label="Estimated budget" icon={<IndianRupee className="h-4 w-4" />}>
            <span className="num text-lg font-semibold">{formatINR(p.estimatedBudget)}</span>
          </Stat>
          <Stat label="Time left" icon={<CalendarRange className="h-4 w-4" />}>
            <span className="text-lg font-semibold">
              {daysLeft === null ? "—" : daysLeft >= 0 ? `${daysLeft} days` : `${-daysLeft} days over`}
            </span>
          </Stat>
        </div>

        <ComingSoon
          embedded
          title="Project dashboard"
          milestone="Milestone 4"
          features={[
            "Budget, BOQ value, invoiced and work-done value",
            "Net cash position with receivables and payables",
            "Budget vs expense by cost code",
            "Month-on-month progress chart",
            "Attendance overview",
            "Project photos",
          ]}
        />
      </div>

      <div className="space-y-5">
        <Card className="p-5">
          <h2 className="text-sm font-semibold">Details</h2>
          <dl className="mt-3 space-y-2.5 text-sm">
            <Row label="Client">{p.clientName ?? "—"}</Row>
            <Row label="Category">{PROJECT_CATEGORY_LABELS[p.category as keyof typeof PROJECT_CATEGORY_LABELS] ?? p.category}</Row>
            <Row label="Stage">{PROJECT_STAGE_LABELS[p.stage as keyof typeof PROJECT_STAGE_LABELS] ?? p.stage}</Row>
            <Row label="Branch">{p.branch?.name ?? "—"}</Row>
            <Row label="Start">{formatDate(p.startDate)}</Row>
            <Row label="End">{formatDate(p.endDate)}</Row>
            <Row label="Site">
              {p.latitude !== null && p.longitude !== null ? (
                <a
                  className="inline-flex items-center gap-1 text-brand-700 hover:underline"
                  href={`https://www.google.com/maps?q=${p.latitude},${p.longitude}`}
                  target="_blank"
                  rel="noreferrer"
                >
                  <MapPin className="h-3.5 w-3.5" /> Map{p.siteRadiusM ? ` · ${p.siteRadiusM} m radius` : ""}
                </a>
              ) : (
                p.address ?? "—"
              )}
            </Row>
          </dl>
        </Card>

        <Card className="p-5">
          <div className="flex items-center justify-between">
            <h2 className="flex items-center gap-2 text-sm font-semibold">
              <Users className="h-4 w-4 text-muted" /> Team
            </h2>
            <Link href={`/c/${companyId}/p/${projectId}/settings`} className="text-xs font-medium text-brand-700 hover:underline">
              Manage
            </Link>
          </div>
          <ul className="mt-3 space-y-2.5">
            {p.team.map((m) => (
              <li key={m.memberId} className="flex items-center gap-2.5">
                <Avatar name={m.name} size="sm" color="#334155" />
                <div className="min-w-0">
                  <p className="truncate text-sm">{m.name}</p>
                  <p className="truncate text-xs text-muted">{m.roleName}</p>
                </div>
              </li>
            ))}
            {!p.team.length && <li className="text-sm text-muted">No one assigned yet.</li>}
          </ul>
        </Card>
      </div>
    </div>
  );
}

function Stat({ label, icon, children }: { label: string; icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <Card className="p-4">
      <p className="flex items-center gap-1.5 text-xs font-medium text-muted">
        {icon} {label}
      </p>
      <div className="mt-2">{children}</div>
    </Card>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex justify-between gap-4">
      <dt className="text-muted">{label}</dt>
      <dd className="text-right text-text">{children}</dd>
    </div>
  );
}
