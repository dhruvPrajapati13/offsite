"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useState, type ReactNode } from "react";
import { AlertTriangle, CalendarRange, ChevronDown, ClipboardList, HardHat, ImageIcon, IndianRupee, MapPin, Users } from "lucide-react";
import { PROJECT_CATEGORY_LABELS, PROJECT_STAGE_LABELS, STAFF_STATUS_LABELS, shortMonthLabel, type ProjectDashboard, type StaffStatus } from "@offsite/shared";
import { formatDate, formatINR, formatINRShort } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Avatar, Badge, Card, ErrorState, ProgressBar, Spinner } from "@/components/ui/misc";
import { BarList, ChartCard, ColumnChart, LineChart, SERIES } from "@/components/charts/charts";
import { useProject } from "@/features/projects/api";
import { shortDay, useProjectDashboard } from "@/features/dashboard/api";

function daysBetween(a: string, b: Date) {
  return Math.round((new Date(`${a}T00:00:00`).getTime() - b.getTime()) / 86_400_000);
}
const money = (n: number) => formatINR(n);

export default function ProjectOverview() {
  const { companyId, projectId } = useParams<{ companyId: string; projectId: string }>();
  const { data: p } = useProject(projectId);
  const dash = useProjectDashboard(projectId);
  const [tab, setTab] = useState<"financial" | "operational" | null>(null);
  if (!p) return null;

  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const daysLeft = p.endDate ? daysBetween(p.endDate, today) : null;
  const d = dash.data;
  // Financial first for people who can see money; everyone else only gets Operational.
  const active = d?.financial ? (tab ?? "financial") : "operational";
  const base = `/c/${companyId}/p/${projectId}`;

  return (
    <div className="grid gap-5 xl:grid-cols-3">
      <div className="min-w-0 space-y-5 xl:col-span-2">
        <div className="grid gap-3 sm:grid-cols-3">
          <Stat label="Progress" icon={<CalendarRange className="h-4 w-4" />}>
            <ProgressBar value={p.progress} />
          </Stat>
          <Stat label="Estimated budget" icon={<IndianRupee className="h-4 w-4" />}>
            <span className="text-lg font-semibold">{formatINR(p.estimatedBudget)}</span>
          </Stat>
          <Stat label="Time left" icon={<CalendarRange className="h-4 w-4" />}>
            <span className={cn("text-lg font-semibold", daysLeft !== null && daysLeft < 0 && "text-red-700")}>
              {daysLeft === null ? "—" : daysLeft >= 0 ? `${daysLeft} days` : `${-daysLeft} days over`}
            </span>
          </Stat>
        </div>

        {dash.isLoading ? (
          <Spinner label="Loading dashboard" />
        ) : dash.error || !d ? (
          <ErrorState error={dash.error} onRetry={() => dash.refetch()} />
        ) : (
          <>
            {d.financial && (
              <div className="inline-flex rounded-lg border border-line bg-white p-0.5" role="tablist" aria-label="Dashboard view">
                {(["financial", "operational"] as const).map((t) => (
                  <button
                    key={t}
                    role="tab"
                    aria-selected={active === t}
                    onClick={() => setTab(t)}
                    className={cn("rounded-md px-3 py-1.5 text-sm", active === t ? "bg-brand-600 font-medium text-white" : "text-muted hover:text-text")}
                  >
                    {t === "financial" ? "Financial" : "Operational"}
                  </button>
                ))}
              </div>
            )}
            {active === "financial" && d.financial ? <Financial f={d.financial} /> : <Operational o={d.operational} base={base} />}
          </>
        )}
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
            <Link href={`${base}/settings`} className="text-xs font-medium text-brand-700 hover:underline">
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

        {d?.operational.staffToday && (
          <Card className="p-5">
            <h2 className="flex items-center gap-2 text-sm font-semibold">
              <HardHat className="h-4 w-4 text-muted" /> Staff on site today
            </h2>
            <ul className="mt-3 space-y-2">
              {d.operational.staffToday.map((s) => (
                <li key={s.memberId} className="flex items-center justify-between gap-2 text-sm">
                  <span className="truncate">{s.name}</span>
                  <span className="shrink-0 text-xs text-muted">
                    {STAFF_STATUS_LABELS[s.status as StaffStatus] ?? s.status}
                    {s.punchIn ? ` · in ${new Date(s.punchIn).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" })}` : ""}
                  </span>
                </li>
              ))}
              {!d.operational.staffToday.length && <li className="text-sm text-muted">No staff marked on this project today.</li>}
            </ul>
          </Card>
        )}
      </div>
    </div>
  );
}

function Financial({ f }: { f: NonNullable<ProjectDashboard["financial"]> }) {
  const [breakup, setBreakup] = useState(false);
  return (
    <div className="space-y-5">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Figure label="Sales invoiced" value={formatINRShort(f.salesInvoiced)} hint="Sales invoices raised" />
        <Figure
          label="Cost to date"
          value={formatINRShort(f.expense)}
          hint={f.expensePct !== null ? `${f.expensePct.toFixed(1)}% of the estimated budget` : "No estimated budget set"}
          tone={f.expensePct !== null && f.expensePct > 100 ? "red" : undefined}
        />
        <Figure label="Money in" value={formatINRShort(f.moneyIn)} hint={`Paid out ${formatINRShort(f.moneyOut)}`} />
        <div className="rounded-xl border border-line bg-white p-4 shadow-xs">
          <p className="text-xs font-medium text-muted">Net cash position</p>
          <p className={cn("mt-1.5 text-2xl font-semibold tracking-tight", f.netPosition < 0 && "text-red-700")}>{formatINRShort(f.netPosition)}</p>
          <button onClick={() => setBreakup((b) => !b)} className="mt-0.5 inline-flex items-center gap-1 text-xs font-medium text-brand-700 hover:underline" aria-expanded={breakup}>
            How it adds up <ChevronDown className={cn("h-3 w-3 transition-transform", breakup && "rotate-180")} />
          </button>
        </div>
      </div>
      {breakup && (
        <Card className="p-5">
          <dl className="max-w-md space-y-2 text-sm">
            <Row label="Project balance (money in − money out)">{money(f.projectBalance)}</Row>
            <Row label="+ Receivables (parties owe you)">{money(f.receivables)}</Row>
            <Row label="− Payables (you owe parties, incl. client advances)">{money(f.payables)}</Row>
            <div className="flex justify-between gap-4 border-t border-line pt-2 font-semibold">
              <dt>Net cash position</dt>
              <dd className="num">{money(f.netPosition)}</dd>
            </div>
          </dl>
        </Card>
      )}

      <ChartCard
        title="Cost by cost code"
        subtitle="Approved purchase bills, site expenses and salaries. Budgets per cost code arrive with BOQ in a later release."
        table={{
          columns: [
            { key: "c", label: "Cost code" },
            { key: "a", label: "Cost", align: "right" },
          ],
          rows: f.byCostCode.map((r) => ({ c: r.code === "—" ? r.name : `${r.code} ${r.name}`, a: money(r.amount) })),
        }}
      >
        {f.byCostCode.length ? (
          <BarList items={f.byCostCode.map((r) => ({ label: r.code === "—" ? r.name : `${r.code} · ${r.name}`, value: r.amount }))} format={money} />
        ) : (
          <p className="text-sm text-muted">No costs recorded yet.</p>
        )}
      </ChartCard>

      <ChartCard
        title="Money in vs out by month"
        subtitle="Payments received against payments, expenses and salaries"
        legend={[
          { name: "Money in", color: SERIES[0] },
          { name: "Money out", color: SERIES[1] },
        ]}
        table={{
          columns: [
            { key: "m", label: "Month" },
            { key: "i", label: "Money in", align: "right" },
            { key: "o", label: "Money out", align: "right" },
          ],
          rows: f.monthly.months.map((m, i) => ({ m: shortMonthLabel(m), i: money(f.monthly.moneyIn[i]), o: money(f.monthly.moneyOut[i]) })),
        }}
      >
        <ColumnChart
          categories={f.monthly.months.map(shortMonthLabel)}
          series={[
            { name: "Money in", color: SERIES[0], values: f.monthly.moneyIn },
            { name: "Money out", color: SERIES[1], values: f.monthly.moneyOut },
          ]}
          format={money}
          axisFormat={formatINRShort}
        />
      </ChartCard>
    </div>
  );
}

function Operational({ o, base }: { o: ProjectDashboard["operational"]; base: string }) {
  const t = o.tasks;
  return (
    <div className="space-y-5">
      <ChartCard
        title="Progress over time"
        subtitle="Overall progress at the end of each month, from recorded task progress"
        table={{
          columns: [
            { key: "m", label: "Month" },
            { key: "v", label: "Progress", align: "right" },
          ],
          rows: o.progress.months.map((m, i) => ({ m: shortMonthLabel(m), v: `${o.progress.values[i]}%` })),
        }}
      >
        {o.progress.months.length ? (
          <LineChart
            labels={o.progress.months.map(shortMonthLabel)}
            series={[{ name: "Progress", color: SERIES[0], values: o.progress.values }]}
            format={(n) => `${n}%`}
            domain={[0, 100]}
            area
          />
        ) : (
          <p className="text-sm text-muted">Plan tasks to see progress here.</p>
        )}
      </ChartCard>

      <Card className="p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold">Tasks</h3>
          <Link href={`${base}/task`} className="text-xs font-medium text-brand-700 hover:underline">
            Open Tasks
          </Link>
        </div>
        <dl className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-5">
          {(
            [
              ["Total", t.total],
              ["Completed", t.completed],
              ["In progress", t.inProgress],
              ["Delayed", t.delayed],
              ["Not started", t.notStarted],
            ] as const
          ).map(([label, n]) => (
            <div key={label} className="rounded-lg bg-surface px-3 py-2">
              <dt className="text-xs text-muted">{label}</dt>
              <dd className={cn("num text-lg font-semibold", label === "Delayed" && n > 0 && "text-red-700")}>{n}</dd>
            </div>
          ))}
        </dl>
        {o.delayedTasks.length > 0 && (
          <ul className="mt-4 divide-y divide-line border-t border-line">
            {o.delayedTasks.map((d) => (
              <li key={d.id} className="flex items-center gap-3 py-2.5 text-sm">
                <AlertTriangle className="h-4 w-4 shrink-0 text-red-600" aria-hidden />
                <span className="min-w-0 flex-1 truncate">{d.name}</span>
                <span className="num shrink-0 text-xs text-muted">{d.progress}% done</span>
                <Badge tone="red">{d.delayDays} days late</Badge>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <ChartCard
        title="Labour on site, last 30 days"
        subtitle={`Named workers present per day (half days count half) · ${o.labour.workers} workers on this project`}
        table={{
          columns: [
            { key: "d", label: "Day" },
            { key: "n", label: "Present", align: "right" },
          ],
          rows: o.labour.days.map((day, i) => ({ d: formatDate(day), n: o.labour.present[i] })),
        }}
      >
        <ColumnChart
          categories={o.labour.days.map(shortDay)}
          series={[{ name: "Present", color: SERIES[0], values: o.labour.present }]}
          format={(n) => `${n} present`}
          axisFormat={(n) => String(n)}
          height={180}
        />
      </ChartCard>

      <div className="grid gap-5 lg:grid-cols-2">
        <Card className="p-5">
          <div className="flex items-center justify-between">
            <h3 className="flex items-center gap-2 text-sm font-semibold">
              <ClipboardList className="h-4 w-4 text-muted" /> Open to-dos
            </h3>
            <Link href={`${base}/todo`} className="text-xs font-medium text-brand-700 hover:underline">
              All to-dos
            </Link>
          </div>
          <ul className="mt-3 space-y-2.5">
            {o.todos.map((td) => (
              <li key={td.id}>
                <Link href={`${base}/todo?open=${td.id}`} className="block rounded-md hover:bg-surface/70">
                  <p className="truncate text-sm">{td.title}</p>
                  <p className={cn("text-xs", td.overdue ? "text-red-700" : "text-muted")}>
                    {[td.assignee, td.dueDate ? `${td.overdue ? "Overdue · " : "Due "}${formatDate(td.dueDate)}` : "No due date"].filter(Boolean).join(" · ")}
                  </p>
                </Link>
              </li>
            ))}
            {!o.todos.length && <li className="text-sm text-muted">No open to-dos.</li>}
          </ul>
        </Card>

        <Card className="p-5">
          <h3 className="flex items-center gap-2 text-sm font-semibold">
            <ImageIcon className="h-4 w-4 text-muted" /> Recent photos
          </h3>
          {o.photos.length ? (
            <ul className="mt-3 grid grid-cols-4 gap-2">
              {o.photos.map((ph) => (
                <li key={ph.id}>
                  <a href={ph.url} target="_blank" rel="noreferrer" title={`${ph.name} · ${ph.source} · ${formatDate(ph.createdAt)}`}>
                    <img src={ph.url} alt={ph.name} className="aspect-square w-full rounded-md border border-line object-cover" />
                  </a>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-3 text-sm text-muted">Photos from progress entries, to-dos and Files appear here.</p>
          )}
        </Card>
      </div>
    </div>
  );
}

function Figure({ label, value, hint, tone }: { label: string; value: string; hint?: string; tone?: "red" }) {
  return (
    <div className="rounded-xl border border-line bg-white p-4 shadow-xs">
      <p className="text-xs font-medium text-muted">{label}</p>
      <p className={cn("mt-1.5 text-2xl font-semibold tracking-tight", tone === "red" && "text-red-700")}>{value}</p>
      {hint && <p className="mt-0.5 text-xs text-muted">{hint}</p>}
    </div>
  );
}

function Stat({ label, icon, children }: { label: string; icon: ReactNode; children: ReactNode }) {
  return (
    <Card className="p-4">
      <p className="flex items-center gap-1.5 text-xs font-medium text-muted">
        {icon} {label}
      </p>
      <div className="mt-2">{children}</div>
    </Card>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex justify-between gap-4">
      <dt className="text-muted">{label}</dt>
      <dd className="text-right text-text">{children}</dd>
    </div>
  );
}
