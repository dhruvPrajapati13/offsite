"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import {
  AlertTriangle,
  ArrowUpRight,
  Building2,
  CheckCircle2,
  HardHat,
  ListChecks,
  PencilRuler,
  Stamp,
  Wallet,
} from "lucide-react";
import { shortMonthLabel, type ActivityItem, type CompanyDashboard } from "@offsite/shared";
import { useCompanyId } from "@/lib/company";
import { formatDate, formatINR, formatINRShort } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Input, Select } from "@/components/ui/form";
import { Avatar, Card, EmptyState, ErrorState, PageHeader, ProgressBar, Spinner } from "@/components/ui/misc";
import { RequirePermission } from "@/components/common/guard";
import { ChartCard, ColumnChart, LineChart, SegmentedBar, SERIES } from "@/components/charts/charts";
import { useMasters } from "@/features/settings/api";
import { useProjects } from "@/features/projects/api";
import { presetRange, RANGE_PRESETS, shortDay, useCompanyDashboard, type RangePreset } from "@/features/dashboard/api";

export default function DashboardPage() {
  return (
    <RequirePermission module="dashboard">
      <Dashboard />
    </RequirePermission>
  );
}

const money = (n: number) => formatINR(n);
const moneyShort = (n: number) => formatINRShort(n);
const days = (n: number) => `${n % 1 ? n.toFixed(1) : n} man-days`;

function Dashboard() {
  const companyId = useCompanyId();
  const [preset, setPreset] = useState<RangePreset>("6m");
  const [custom, setCustom] = useState(presetRange("6m"));
  const [projectId, setProjectId] = useState("");
  const [branchId, setBranchId] = useState("");
  const range = preset === "custom" ? custom : presetRange(preset);
  const dash = useCompanyDashboard({ ...range, projectId, branchId });
  const projects = useProjects({});
  const branches = useMasters("branches");
  const d = dash.data;
  const refetching = dash.isFetching && !dash.isLoading;

  return (
    <div>
      <PageHeader title="Dashboard" description="Projects, money, people and pending work across your company" />

      {/* One filter row scopes everything below the "Today" tiles. */}
      <div className="mb-6 flex flex-wrap items-end gap-3">
        <label className="space-y-1 text-[13px] font-medium">
          <span className="block">Period</span>
          <Select className="w-48" value={preset} onChange={(e) => setPreset(e.target.value as RangePreset)} aria-label="Period">
            {RANGE_PRESETS.map((p) => (
              <option key={p.key} value={p.key}>
                {p.label}
              </option>
            ))}
          </Select>
        </label>
        {preset === "custom" && (
          <>
            <label className="space-y-1 text-[13px] font-medium">
              <span className="block">From</span>
              <Input type="date" className="w-40" value={custom.from} max={custom.to} onChange={(e) => e.target.value && setCustom((c) => ({ ...c, from: e.target.value }))} />
            </label>
            <label className="space-y-1 text-[13px] font-medium">
              <span className="block">To</span>
              <Input type="date" className="w-40" value={custom.to} min={custom.from} onChange={(e) => e.target.value && setCustom((c) => ({ ...c, to: e.target.value }))} />
            </label>
          </>
        )}
        <label className="space-y-1 text-[13px] font-medium">
          <span className="block">Project</span>
          <Select className="w-56" value={projectId} onChange={(e) => setProjectId(e.target.value)} aria-label="Project">
            <option value="">All projects</option>
            {projects.data?.items.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </Select>
        </label>
        {!!branches.data?.length && (
          <label className="space-y-1 text-[13px] font-medium">
            <span className="block">Branch</span>
            <Select className="w-44" value={branchId} onChange={(e) => setBranchId(e.target.value)} aria-label="Branch">
              <option value="">All branches</option>
              {branches.data.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </Select>
          </label>
        )}
        {d && <p className="pb-2 text-xs text-muted">{`${formatDate(d.range.from)} – ${formatDate(d.range.to)}`}</p>}
      </div>

      {dash.isLoading ? (
        <Spinner label="Loading dashboard" />
      ) : dash.error || !d ? (
        <ErrorState error={dash.error} onRetry={() => dash.refetch()} />
      ) : (
        <div className="space-y-6">
          <Kpis kpis={d.kpis} companyId={companyId} />
          <Charts d={d} loading={refetching} />
          <ProjectsTable rows={d.projects} companyId={companyId} showMoney={!!d.money} loading={refetching} />
          <Activity items={d.activity} />
        </div>
      )}
    </div>
  );
}

function Kpis({ kpis: k, companyId }: { kpis: CompanyDashboard["kpis"]; companyId: string }) {
  const base = `/c/${companyId}`;
  const hasMoney = k.netCash !== null;
  const staff = k.staffPresentToday !== null ? `${k.staffPresentToday % 1 ? k.staffPresentToday.toFixed(1) : k.staffPresentToday} / ${k.staffTotal}` : null;
  return (
    <section aria-label="Today" className={cn("grid gap-4", hasMoney && "xl:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]")}>
      {hasMoney && (
        <Card className="flex flex-col p-5 lg:p-6">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-[13px] text-muted">Net cash position</p>
              <p className={cn("num mt-2 text-4xl font-semibold tracking-[-0.025em]", k.netCash! < 0 && "text-red-700")} title={formatINR(k.netCash!)}>
                {formatINRShort(k.netCash!)}
              </p>
            </div>
            <Link href={`${base}/finance`} className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-brand-700 hover:bg-brand-50">
              Finance <ArrowUpRight className="h-3.5 w-3.5" aria-hidden />
            </Link>
          </div>
          {/* How the figure adds up, as a sum you can read left to right. */}
          <div className="mt-6 grid grid-cols-[1fr_auto_1fr_auto_1fr] items-end gap-x-3 border-t border-line pt-4">
            <Part label="Cash & bank" value={k.cashAndBank} href={`${base}/finance/accounts`} />
            <Op>+</Op>
            <Part label="Receivables" value={k.receivables} href={`${base}/finance/parties`} />
            <Op>−</Op>
            <Part label="Payables" value={k.payables} href={`${base}/finance/parties`} />
          </div>
          {k.payrollDue && (
            <Link href={`${base}/payroll`} className="mt-4 flex items-center justify-between gap-3 rounded-lg bg-ink-50 px-3 py-2 text-[13px] transition-colors hover:bg-ink-100">
              <span className="text-muted">
                Payroll due
                <span className="ml-1.5 text-xs">
                  {k.payrollDue.basis === "run" ? `${shortMonthLabel(k.payrollDue.month!)} run, not yet paid` : "estimate from monthly salaries"}
                </span>
              </span>
              <span className="num font-medium text-text">{formatINRShort(k.payrollDue.amount)}</span>
            </Link>
          )}
        </Card>
      )}
      <div className={cn("grid gap-4 sm:grid-cols-2", !hasMoney && "lg:grid-cols-4")}>
        <Tile label="Pending approvals" href={`${base}/approvals`} value={String(k.pendingApprovals)} hint="Waiting for you" accent={k.pendingApprovals > 0} />
        <Tile label="My open to-dos" href={`${base}/me`} value={String(k.myOpenTodos)} hint="Assigned to you" />
        <Tile label="Active projects" href={`${base}/projects`} value={String(k.activeProjects)} hint="Ongoing" />
        {staff ? (
          <Tile label="Staff present today" href={`${base}/team-schedule`} value={staff} hint="Half days count half" />
        ) : (
          !hasMoney &&
          k.payrollDue && <Tile label="Payroll due" href={`${base}/payroll`} value={formatINRShort(k.payrollDue.amount)} hint="Not yet paid" />
        )}
      </div>
    </section>
  );
}

function Part({ label, value, href }: { label: string; value: number | null; href: string }) {
  return (
    <Link href={href} className="group min-w-0 rounded-lg -m-1 p-1 transition-colors hover:bg-ink-50">
      <p className="truncate text-xs text-muted group-hover:text-text-2">{label}</p>
      <p className="num mt-1 truncate text-base font-semibold text-text">{value === null ? "—" : formatINRShort(value)}</p>
    </Link>
  );
}

function Op({ children }: { children: ReactNode }) {
  return (
    <span className="pb-0.5 text-lg text-ink-300" aria-hidden>
      {children}
    </span>
  );
}

function Tile({ label, value, hint, href, accent }: { label: string; value: string; hint?: string; href?: string; accent?: boolean }) {
  const body = (
    <>
      <p className="flex items-center justify-between gap-2 text-[13px] text-muted">
        {label}
        {href && <ArrowUpRight className="h-3.5 w-3.5 opacity-0 transition-opacity group-hover:opacity-100" aria-hidden />}
      </p>
      <p className="num mt-2 flex items-center gap-2 text-[28px] leading-none font-semibold tracking-[-0.02em]">
        {value}
        {accent && <span className="h-2 w-2 rounded-full bg-amber-accent" aria-label="Needs attention" />}
      </p>
      {hint && <p className="mt-2 text-xs text-muted">{hint}</p>}
    </>
  );
  const cls = "group block rounded-xl border border-line bg-white p-5 shadow-sm";
  return href ? (
    <Link href={href} className={cn(cls, "transition-colors hover:border-line-strong")}>
      {body}
    </Link>
  ) : (
    <div className={cls}>{body}</div>
  );
}

function Charts({ d, loading }: { d: CompanyDashboard; loading: boolean }) {
  const m = d.money;
  const s = d.salaryByStaffType;
  const a = d.attendanceTrend;
  if (!m && !s && !a) return null;
  const months = m?.months.map(shortMonthLabel) ?? [];
  return (
    <div className="grid gap-5 xl:grid-cols-2">
      {m && (
        <ChartCard
          title="Cash in vs cash out"
          subtitle="Running totals over the period: payments received against payments, expenses and salaries"
          legend={[
            { name: "Cash in", color: SERIES[0] },
            { name: "Cash out", color: SERIES[1] },
          ]}
          legendShape="line"
          loading={loading}
          table={{
            columns: [
              { key: "month", label: "Month" },
              { key: "in", label: "Cash in (to date)", align: "right" },
              { key: "out", label: "Cash out (to date)", align: "right" },
            ],
            rows: m.months.map((mo, i) => ({ month: shortMonthLabel(mo), in: money(m.cumulativeIn[i]), out: money(m.cumulativeOut[i]) })),
          }}
        >
          <LineChart
            labels={months}
            series={[
              { name: "Cash in", color: SERIES[0], values: m.cumulativeIn },
              { name: "Cash out", color: SERIES[1], values: m.cumulativeOut },
            ]}
            format={money}
            axisFormat={moneyShort}
          />
        </ChartCard>
      )}
      {m && (
        <ChartCard
          title="Spending by type"
          subtitle="Purchase bills (material and labour), site expenses and salaries, per month"
          legend={[
            { name: "Purchase bills", color: SERIES[0] },
            { name: "Site expenses", color: SERIES[1] },
            { name: "Salaries", color: SERIES[2] },
          ]}
          loading={loading}
          table={{
            columns: [
              { key: "month", label: "Month" },
              { key: "p", label: "Purchase bills", align: "right" },
              { key: "e", label: "Site expenses", align: "right" },
              { key: "s", label: "Salaries", align: "right" },
            ],
            rows: m.months.map((mo, i) => ({ month: shortMonthLabel(mo), p: money(m.purchases[i]), e: money(m.expenses[i]), s: money(m.salaries[i]) })),
          }}
        >
          <ColumnChart
            categories={months}
            series={[
              { name: "Purchase bills", color: SERIES[0], values: m.purchases },
              { name: "Site expenses", color: SERIES[1], values: m.expenses },
              { name: "Salaries", color: SERIES[2], values: m.salaries },
            ]}
            format={money}
            axisFormat={moneyShort}
          />
        </ChartCard>
      )}
      {m && (
        <ChartCard
          title="Receivables vs payables"
          subtitle="What parties owe you against what you owe them, today"
          loading={loading}
          table={{
            columns: [
              { key: "k", label: "" },
              { key: "v", label: "Amount", align: "right" },
            ],
            rows: [
              { k: "Receivables (parties owe you)", v: money(m.receivables) },
              { k: "Payables (you owe parties, incl. client advances)", v: money(m.payables) },
            ],
          }}
        >
          <SegmentedBar
            parts={[
              { name: "Receivables", value: m.receivables, color: SERIES[0] },
              { name: "Payables", value: m.payables, color: SERIES[1] },
            ]}
            format={money}
          />
        </ChartCard>
      )}
      {s && (
        <ChartCard
          title="Salary cost by staff type"
          subtitle="Paid payroll (gross + overtime) for months in the period, and labour wages earned on site"
          loading={loading}
          table={{
            columns: [
              { key: "k", label: "Staff type" },
              { key: "v", label: "Cost", align: "right" },
            ],
            rows: [
              { k: "Office staff", v: money(s.office) },
              { k: "Site staff", v: money(s.site) },
              { k: "Labour (contractor workers)", v: money(s.labour) },
            ],
          }}
        >
          <SegmentedBar
            parts={[
              { name: "Office staff", value: s.office, color: SERIES[0] },
              { name: "Site staff", value: s.site, color: SERIES[1] },
              { name: "Labour", value: s.labour, color: SERIES[2] },
            ]}
            format={money}
          />
        </ChartCard>
      )}
      {a && (
        <ChartCard
          title="Attendance, last 30 days"
          subtitle="People on duty per day; half days count half"
          legend={[
            { name: "Staff", color: SERIES[0] },
            { name: "Labour", color: SERIES[1] },
          ]}
          legendShape="line"
          className="xl:col-span-2"
          loading={loading}
          table={{
            columns: [
              { key: "day", label: "Day" },
              { key: "s", label: "Staff", align: "right" },
              { key: "l", label: "Labour", align: "right" },
            ],
            rows: a.days.map((day, i) => ({ day: formatDate(day), s: a.staff[i], l: a.labour[i] })),
          }}
        >
          <LineChart
            labels={a.days.map(shortDay)}
            series={[
              { name: "Staff", color: SERIES[0], values: a.staff },
              { name: "Labour", color: SERIES[1], values: a.labour },
            ]}
            format={days}
            axisFormat={(n) => String(n)}
            height={200}
          />
        </ChartCard>
      )}
    </div>
  );
}

function ProjectsTable({ rows, companyId, showMoney, loading }: { rows: CompanyDashboard["projects"]; companyId: string; showMoney: boolean; loading: boolean }) {
  const router = useRouter();
  return (
    <Card className={cn("overflow-hidden transition-opacity", loading && "opacity-50")}>
      <div className="border-b border-line px-5 py-4">
        <h3 className="text-sm font-semibold">Active projects</h3>
        <p className="mt-0.5 text-xs text-muted">Cost to date is approved purchase bills, site expenses and salaries charged to the project</p>
      </div>
      {!rows.length ? (
        <EmptyState icon={<Building2 className="h-5 w-5" />} title="No active projects in this view" />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-line text-left text-xs text-muted">
                <th className="px-5 py-2.5 font-medium">Project</th>
                <th className="px-3 py-2.5 font-medium">Progress</th>
                {showMoney && <th className="px-3 py-2.5 text-right font-medium">Cost to date / budget</th>}
                {showMoney && <th className="hidden px-3 py-2.5 text-right font-medium md:table-cell">In / Out</th>}
                <th className="px-3 py-2.5 text-right font-medium">Delayed tasks</th>
                <th className="hidden px-5 py-2.5 text-right font-medium sm:table-cell">Open to-dos</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((p) => (
                <tr key={p.id} className="cursor-pointer border-b border-line last:border-0 hover:bg-surface/70" onClick={() => router.push(`/c/${companyId}/p/${p.id}/dashboard`)}>
                  <td className="px-5 py-3">
                    <Link href={`/c/${companyId}/p/${p.id}/dashboard`} className="flex items-center gap-2.5" onClick={(e) => e.stopPropagation()}>
                      <Avatar name={p.name} color={p.color} size="sm" />
                      <span className="min-w-0">
                        <span className="block truncate font-medium">{p.name}</span>
                        {p.city && <span className="block text-xs text-muted">{p.city}</span>}
                      </span>
                    </Link>
                  </td>
                  <td className="px-3 py-3">
                    <ProgressBar value={p.progress} />
                  </td>
                  {showMoney && (
                    <td className="num px-3 py-3 text-right">
                      {formatINRShort(p.expense)}
                      <span className="text-muted"> / {formatINRShort(p.estimatedBudget)}</span>
                      {p.expensePct !== null && (
                        <span className={cn("block text-xs", p.expensePct > 100 ? "text-red-700" : "text-muted")}>{p.expensePct.toFixed(1)}% of budget</span>
                      )}
                    </td>
                  )}
                  {showMoney && (
                    <td className="num hidden px-3 py-3 text-right md:table-cell">
                      {formatINRShort(p.moneyIn)}
                      <span className="text-muted"> / {formatINRShort(p.moneyOut)}</span>
                    </td>
                  )}
                  <td className="px-3 py-3 text-right">
                    {p.delayedTasks ? (
                      <span className="inline-flex items-center gap-1 text-red-700">
                        <AlertTriangle className="h-3.5 w-3.5" aria-hidden /> <span className="num">{p.delayedTasks}</span>
                        <span className="sr-only">delayed</span>
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-muted">
                        <CheckCircle2 className="h-3.5 w-3.5" aria-hidden /> None
                      </span>
                    )}
                  </td>
                  <td className="num hidden px-5 py-3 text-right sm:table-cell">{p.openTodos}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

const ACTIVITY_ICONS: Record<ActivityItem["kind"], ReactNode> = {
  transaction: <Wallet className="h-3.5 w-3.5" />,
  approval: <Stamp className="h-3.5 w-3.5" />,
  progress: <ListChecks className="h-3.5 w-3.5" />,
  todo_done: <CheckCircle2 className="h-3.5 w-3.5" />,
  drawing: <PencilRuler className="h-3.5 w-3.5" />,
};

function timeAgo(iso: string) {
  const mins = Math.round((Date.now() - new Date(iso).getTime()) / 60_000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours} h ago`;
  return formatDate(iso);
}

function Activity({ items }: { items: ActivityItem[] }) {
  return (
    <Card>
      <div className="border-b border-line px-5 py-4">
        <h3 className="text-sm font-semibold">Recent activity</h3>
        <p className="mt-0.5 text-xs text-muted">Money entries, approvals, progress, finished to-dos and drawings</p>
      </div>
      {!items.length ? (
        <EmptyState icon={<HardHat className="h-5 w-5" />} title="Nothing yet">
          Work recorded on projects shows up here.
        </EmptyState>
      ) : (
        <ul>
          {items.map((i) => (
            <li key={i.id} className="border-b border-line last:border-0">
              <Link href={i.link} className="group flex gap-3 px-5 py-3 hover:bg-surface/70">
                <span className="mt-0.5 rounded-md bg-surface p-1.5 text-muted">{ACTIVITY_ICONS[i.kind]}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm">{i.title}</span>
                  <span className="block truncate text-xs text-muted">
                    {[i.actor, i.projectName ?? "Company", i.detail].filter(Boolean).join(" · ")}
                  </span>
                </span>
                <span className="shrink-0 text-xs text-muted">{timeAgo(i.at)}</span>
                <ArrowUpRight className="h-3.5 w-3.5 shrink-0 text-muted opacity-0 group-hover:opacity-100" aria-hidden />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
