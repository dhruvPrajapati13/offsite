"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import {
  AlertTriangle,
  ArrowUpRight,
  Building2,
  CalendarDays,
  CheckCircle2,
  HardHat,
  ListChecks,
  PencilRuler,
  Stamp,
  Users,
  Wallet,
} from "lucide-react";
import { shortMonthLabel, type ActivityItem, type CompanyDashboard } from "@offsite/shared";
import { useCompanyId, usePermission } from "@/lib/company";
import { formatDate, formatINR, formatINRShort } from "@/lib/format";
import { cn } from "@/lib/utils";
import { FilterBar } from "@/components/ui/filter-bar";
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
      <PageHeader
        title="Dashboard"
        actions={d && (
          <span className="inline-flex items-center gap-2 text-sm text-muted">
            <CalendarDays size={16} aria-hidden /> {formatDate(d.range.from)} – {formatDate(d.range.to)}
          </span>
        )}
      />

      {/* One filter row scopes everything below the "Today" tiles. */}
      <div className="mb-5 phone:mb-4">
        <FilterBar
          className="gap-3"
          count={[preset !== "6m", projectId, branchId].filter(Boolean).length}
          onClear={() => {
            setPreset("6m");
            setProjectId("");
            setBranchId("");
          }}
          phoneClear
        >
          <label className="space-y-1 text-[13px] font-medium">
            <span className="sr-only">Period</span>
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
              <label className="half space-y-1 text-[13px] font-medium">
                <span className="block">From</span>
                <Input type="date" className="w-40" value={custom.from} max={custom.to} onChange={(e) => e.target.value && setCustom((c) => ({ ...c, from: e.target.value }))} />
              </label>
              <label className="half space-y-1 text-[13px] font-medium">
                <span className="block">To</span>
                <Input type="date" className="w-40" value={custom.to} min={custom.from} onChange={(e) => e.target.value && setCustom((c) => ({ ...c, to: e.target.value }))} />
              </label>
            </>
          )}
          <label className="space-y-1 text-[13px] font-medium">
            <span className="sr-only">Project</span>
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
              <span className="sr-only">Branch</span>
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
        </FilterBar>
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
  const canApprovals = usePermission("approvalInbox");
  const canProjects = usePermission("project");
  const staff = k.staffPresentToday !== null ? `${k.staffPresentToday % 1 ? k.staffPresentToday.toFixed(1) : k.staffPresentToday} / ${k.staffTotal}` : null;
  return (
    <section aria-label="Today" className={cn("grid grid-cols-1 gap-4", hasMoney && "xl:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]")}>
      {hasMoney && (
        <Card className="cash-summary flex min-w-0 flex-col justify-between border-transparent p-4 text-white sm:p-6">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-sm font-medium text-ink-100">Net cash position</p>
              <p className={cn("num mt-2 text-3xl font-semibold tracking-tight sm:text-4xl", k.netCash! < 0 && "text-red-200")} title={formatINR(k.netCash!)}>
                {formatINRShort(k.netCash!)}
              </p>
            </div>
            <Link href={`${base}/finance/overview`} className="inline-flex items-center gap-1 rounded-lg bg-white/10 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-white/20">
              Finance <ArrowUpRight className="h-3.5 w-3.5" aria-hidden />
            </Link>
          </div>
          {/* How the figure adds up, as a sum you can read left to right. */}
          <div className="mt-5 grid items-end gap-x-1 gap-y-2 border-t border-white/20 pt-4 min-[420px]:grid-cols-[1fr_auto_1fr_auto_1fr] sm:gap-x-3">
            <Part label="Cash & bank" value={k.cashAndBank} href={`${base}/finance/accounts`} />
            <Op>+</Op>
            <Part label="Receivables" value={k.receivables} href={`${base}/finance/parties`} />
            <Op>−</Op>
            <Part label="Payables" value={k.payables} href={`${base}/finance/parties`} />
          </div>
          {k.payrollDue && (
            <Link href={`${base}/payroll`} className="mt-4 flex items-center justify-between gap-3 rounded-lg bg-white/10 px-3 py-2 text-[13px] transition-colors hover:bg-white/15">
              <span>
                Payroll due
                <span className="ml-1.5 text-xs text-ink-100">
                  {k.payrollDue.basis === "run" ? `${shortMonthLabel(k.payrollDue.month!)} run, not yet paid` : "estimate from monthly salaries"}
                </span>
              </span>
              <span className="num whitespace-nowrap font-semibold">{formatINRShort(k.payrollDue.amount)}</span>
            </Link>
          )}
        </Card>
      )}
      <div className={cn("grid gap-3 sm:grid-cols-2 sm:gap-4", !hasMoney && (staff || k.payrollDue) && "lg:grid-cols-3")}>
        <Tile icon={<Stamp />} label="Pending approvals" href={canApprovals ? `${base}/approvals` : undefined} value={String(k.pendingApprovals)} hint="Waiting for you" accent={k.pendingApprovals > 0} />
        <Tile icon={<HardHat />} label="Active projects" href={canProjects ? `${base}/projects` : undefined} value={String(k.activeProjects)} hint="Ongoing" />
        {staff ? (
          <Tile icon={<Users />} label="Staff present today" href={`${base}/team-schedule`} value={staff} hint="Includes half days" ratio={k.staffTotal ? k.staffPresentToday! / k.staffTotal : undefined} className={cn(hasMoney && "sm:col-span-2")} />
        ) : (
          !hasMoney &&
          k.payrollDue && <Tile icon={<Wallet />} label="Payroll due" href={`${base}/payroll`} value={formatINRShort(k.payrollDue.amount)} hint="Not yet paid" />
        )}
      </div>
    </section>
  );
}

function Part({ label, value, href }: { label: string; value: number | null; href: string }) {
  return (
    <Link href={href} className="-m-1 flex min-w-0 items-center justify-between rounded-lg p-1 transition-colors hover:bg-white/10 min-[420px]:block">
      <p className="text-xs text-ink-100">{label}</p>
      <p className="num text-sm font-semibold min-[420px]:mt-1 sm:text-base">{value === null ? "—" : formatINRShort(value)}</p>
    </Link>
  );
}

function Op({ children }: { children: ReactNode }) {
  return (
    <span className="hidden pb-0.5 text-lg text-ink-200 min-[420px]:block" aria-hidden>
      {children}
    </span>
  );
}

function Tile({ label, value, hint, href, icon, accent, ratio, className }: {
  label: string;
  value: string;
  hint: string;
  /** Left out when the role can't open the page. */
  href?: string;
  icon: ReactNode;
  accent?: boolean;
  ratio?: number;
  className?: string;
}) {
  const box = cn(
    "group relative grid grid-cols-[1fr_auto] items-center gap-x-3 gap-y-1 rounded-2xl border border-line bg-white p-4 shadow-sm transition-colors sm:flex sm:flex-col sm:items-stretch sm:justify-center sm:gap-y-2 sm:px-5",
    href && "hover:border-brand-400",
    className,
  );
  const content = (
    <>
      <span className="flex items-center gap-2 pr-4 text-[13px] font-medium text-text-2">
        <span className={cn("[&_svg]:size-4", accent ? "text-amber-700" : "text-brand-600")} aria-hidden>{icon}</span>
        {label}
      </span>
      {href && <ArrowUpRight className="absolute top-4 right-4 hidden size-4 text-ink-400 group-hover:text-brand-700 sm:block" aria-hidden />}
      <span className="num col-start-2 row-span-2 row-start-1 text-2xl leading-none font-semibold tracking-tight sm:text-[28px]">{value}</span>
      {ratio !== undefined && (
        <span className="absolute top-1/2 right-12 hidden size-16 -translate-y-1/2 place-items-center rounded-full text-sm font-semibold text-brand-700 sm:grid"
          style={{ background: `conic-gradient(var(--color-brand-600) ${Math.min(1, ratio) * 100}%, var(--color-brand-50) 0)` }}>
          <span className="num grid size-13 place-items-center rounded-full bg-white">{Math.round(ratio * 100)}%</span>
        </span>
      )}
      <span className={cn("text-xs", accent ? "text-amber-800" : "text-muted")}>{hint}</span>
    </>
  );
  return href ? <Link href={href} className={box}>{content}</Link> : <div className={box}>{content}</div>;
}

function Attention({ rows, showMoney, loading }: {
  rows: CompanyDashboard["projects"];
  showMoney: boolean;
  loading: boolean;
}) {
  const companyId = useCompanyId();
  const canOpen = usePermission("project");
  const [expanded, setExpanded] = useState(false);
  return (
    <Card className={cn("min-w-0 p-5 transition-opacity sm:p-6", loading && "opacity-50")}>
      <div className="flex items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 font-semibold">
          Needs attention
          <span className="num rounded-full bg-amber-100 px-2 py-0.5 text-xs text-amber-900">{rows.length}</span>
        </h2>
        {rows.length > 4 && (
          <button type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)} className="text-xs font-medium text-brand-700 hover:underline">
            {expanded ? "Show less" : "View all"}
          </button>
        )}
      </div>
      <p className="mt-1 text-xs text-muted">{showMoney ? "Projects with delays or budget overruns." : "Projects with delayed tasks."}</p>
      <ul className="mt-3 divide-y divide-line">
        {(expanded ? rows : rows.slice(0, 4)).map((p) => {
          const over = showMoney && p.expensePct !== null && p.expensePct > 100;
          const content = (
            <>
              <Avatar name={p.name} color={p.color} size="sm" />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium">{p.name}</span>
                <span className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-xs">
                  {p.delayedTasks > 0 && (
                    <span className="inline-flex items-center gap-1 text-amber-800">
                      <AlertTriangle size={13} aria-hidden /> {p.delayedTasks} delayed {p.delayedTasks === 1 ? "task" : "tasks"}
                    </span>
                  )}
                  {over && <span className="text-red-700">{p.expensePct!.toFixed(1)}% of budget</span>}
                </span>
              </span>
            </>
          );
          return (
            <li key={p.id}>
              {canOpen ? (
                <Link href={`/c/${companyId}/p/${p.id}/${over ? "dashboard" : "task"}`} className="group -mx-2 flex items-center gap-3 rounded-lg px-2 py-3 hover:bg-brand-50">
                  {content}
                  <ArrowUpRight size={16} aria-hidden className="text-ink-400 group-hover:text-brand-700" />
                </Link>
              ) : <div className="flex items-center gap-3 py-3">{content}</div>}
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

function Charts({ d, loading }: { d: CompanyDashboard; loading: boolean }) {
  const m = d.money;
  const s = d.salaryByStaffType;
  const a = d.attendanceTrend;
  const attention = d.projects
    .filter((p) => p.delayedTasks > 0 || (m && (p.expensePct ?? 0) > 100))
    .sort((a, b) => {
      const overBudget = (p: typeof a) => Number(!!m && (p.expensePct ?? 0) > 100);
      return overBudget(b) - overBudget(a) || b.delayedTasks - a.delayedTasks;
    });
  if (!m && !s && !a && !attention.length) return null;
  const months = m?.months.map(shortMonthLabel) ?? [];
  return (
    <div className="grid min-w-0 grid-cols-1 gap-5 xl:grid-cols-2 xl:[&>*:last-child:nth-child(odd)]:col-span-2">
      {m && (
        <ChartCard
          title="Cash in vs cash out"
          subtitle="Cumulative receipts and outgoings, including salaries."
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
            area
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
      {attention.length > 0 && <Attention rows={attention} showMoney={!!m} loading={loading} />}
      {m && (
        <ChartCard
          title="Spending by type"
          subtitle="Monthly purchases, site expenses and salaries."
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
          subtitle={`What parties owe you against what you owe them, today${m?.openingBalances === false ? ", without opening balances" : ""}`}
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
    <Card className={cn("min-w-0 max-w-full overflow-hidden transition-opacity", loading && "opacity-50")}>
      <div className="border-b border-line px-5 py-4">
        <h3 className="text-sm font-semibold">Active projects</h3>
        <p className="mt-0.5 text-xs text-muted">Cost to date is approved purchase bills, site expenses and salaries charged to the project</p>
      </div>
      {!rows.length ? (
        <EmptyState icon={<Building2 className="h-5 w-5" />} title="No active projects in this view" />
      ) : (
        <div className="w-full md:overflow-x-auto">
          <table className="w-full text-sm max-md:block">
            <thead className="max-md:hidden">
              <tr className="border-b border-line text-left text-xs text-muted">
                <th className="px-5 py-2.5 font-medium">Project</th>
                <th className="px-3 py-2.5 font-medium">Progress</th>
                {showMoney && <th className="px-3 py-2.5 text-right font-medium">Cost to date / budget</th>}
                {showMoney && <th className="hidden px-3 py-2.5 text-right font-medium md:table-cell">In / Out</th>}
                <th className="px-5 py-2.5 text-right font-medium">Delayed tasks</th>
              </tr>
            </thead>
            <tbody className="max-md:block">
              {rows.map((p) => (
                <tr key={p.id} className="cursor-pointer border-b border-line last:border-0 hover:bg-surface/70 max-md:grid max-md:grid-cols-2 max-md:items-center max-md:gap-x-2 max-md:gap-y-3 max-md:p-4 max-md:[&_td]:p-0" onClick={() => router.push(`/c/${companyId}/p/${p.id}/dashboard`)}>
                  <td className="min-w-0 px-5 py-3 max-md:col-span-2">
                    <Link href={`/c/${companyId}/p/${p.id}/dashboard`} className="flex items-center gap-2.5" onClick={(e) => e.stopPropagation()}>
                      <Avatar name={p.name} color={p.color} size="sm" />
                      <span className="min-w-0">
                        <span className="block truncate font-medium">{p.name}</span>
                        {p.city && <span className="block text-xs text-muted">{p.city}</span>}
                      </span>
                    </Link>
                  </td>
                  <td className="px-3 py-3">
                    <span className="sr-only">Progress</span>
                    <ProgressBar value={p.progress} />
                  </td>
                  {showMoney && (
                    <td className="num px-3 py-3 text-right max-md:col-span-2 max-md:text-left">
                      <span className="mr-2 text-xs text-muted md:hidden">Cost / budget</span>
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
                  <td className="px-5 py-3 text-right max-md:col-start-2 max-md:row-start-2">
                    <span className="mr-1 text-xs text-muted md:hidden">Delayed</span>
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

function ActivityLine({ link, children }: { link: string | null; children: ReactNode }) {
  const box = "group flex gap-3 px-5 py-3";
  return link ? <Link href={link} className={cn(box, "hover:bg-surface/70")}>{children}</Link> : <div className={box}>{children}</div>;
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
              <ActivityLine link={i.link}>
                <span className="mt-0.5 rounded-md bg-surface p-1.5 text-muted">{ACTIVITY_ICONS[i.kind]}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm">{i.title}</span>
                  <span className="block truncate text-xs text-muted">
                    {[i.actor, i.projectName ?? "Company", i.detail].filter(Boolean).join(" · ")}
                  </span>
                </span>
                <span className="shrink-0 text-xs text-muted">{timeAgo(i.at)}</span>
                {i.link && <ArrowUpRight className="h-3.5 w-3.5 shrink-0 text-muted opacity-0 group-hover:opacity-100" aria-hidden />}
              </ActivityLine>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
