"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useState, type ReactNode } from "react";
import { AlertTriangle, CalendarRange, ChartNoAxesCombined, ChevronDown, HardHat, ImageIcon, IndianRupee, MapPin, Users } from "lucide-react";
import { PROJECT_CATEGORY_LABELS, PROJECT_STAGE_LABELS, STAFF_STATUS_LABELS, shortMonthLabel, type ProjectDashboard, type StaffStatus } from "@offsite/shared";
import { formatDate, formatINR, formatINRShort } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Avatar, Badge, Card, ErrorState, Spinner, segItem, segTrack } from "@/components/ui/misc";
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
  if (!p) return <Spinner label="Loading dashboard" />;

  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const daysLeft = p.endDate ? daysBetween(p.endDate, today) : null;
  const d = dash.data;
  // Financial first for people who can see money; everyone else only gets Operational.
  const active = d?.financial ? (tab ?? "financial") : "operational";
  const base = `/c/${companyId}/p/${projectId}`;

  return (
    <div className="grid gap-5 xl:grid-cols-3">
      <div className="@container min-w-0 space-y-5 xl:col-span-2">
        <section aria-label="Project summary" className="cash-summary grid divide-y divide-white/20 rounded-2xl px-5 py-2 text-white shadow-sm @xl:grid-cols-3 @xl:divide-x @xl:divide-y-0 @xl:px-0 @xl:py-5">
          <Stat label="Progress" icon={<ChartNoAxesCombined className="h-4 w-4" />}>
            <div className="flex items-center gap-2.5">
              <div className="h-1.5 w-20 overflow-hidden rounded-full bg-white/25 @xl:flex-1">
                <div className="h-full rounded-full bg-highlight" style={{ width: `${Math.min(100, Math.max(0, p.progress))}%` }} />
              </div>
              <span className="num text-lg font-semibold">{Number(p.progress.toFixed(1))}%</span>
            </div>
          </Stat>
          <Stat label="Estimated budget" icon={<IndianRupee className="h-4 w-4" />}>
            <span className="text-lg font-semibold">{formatINR(p.estimatedBudget)}</span>
          </Stat>
          <Stat label="Time left" icon={<CalendarRange className="h-4 w-4" />}>
            <span className={cn("text-lg font-semibold", daysLeft !== null && daysLeft < 0 && "text-red-200")}>
              {daysLeft === null ? "—" : daysLeft >= 0 ? `${daysLeft} days` : `${-daysLeft} days over`}
            </span>
          </Stat>
        </section>

        {dash.isLoading ? (
          <Spinner label="Loading dashboard" />
        ) : dash.error || !d ? (
          <ErrorState error={dash.error} onRetry={() => dash.refetch()} />
        ) : (
          <>
            {d.financial && (
              <div className={segTrack} role="tablist" aria-label="Dashboard view">
                {(["financial", "operational"] as const).map((t) => (
                  <button
                    key={t}
                    role="tab"
                    aria-selected={active === t}
                    onClick={() => setTab(t)}
                    className={segItem(active === t)}
                  >
                    {t === "financial" ? "Financial" : "Operational"}
                  </button>
                ))}
              </div>
            )}
            {active === "financial" && d.financial ? <Financial f={d.financial} c={d.commercial} /> : <Operational o={d.operational} base={base} />}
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

/** The BOQ against what is billed, received and spent. Income and cost are before GST. */
function Commercial({ c }: { c: NonNullable<ProjectDashboard["commercial"]> }) {
  const share = (n: number) => (c.boqValue ? `${((n / c.boqValue) * 100).toFixed(1)}% of the BOQ` : undefined);
  return (
    <section aria-label="BOQ and margin" className="grid grid-cols-2 gap-3 @2xl:grid-cols-3">
      <Figure label="BOQ value" value={formatINRShort(c.boqValue)} hint={`${c.boqCount} agreed BOQ${c.boqCount === 1 ? "" : "s"}, before GST`} />
      <Figure label="Work done" value={formatINRShort(c.workDone)} hint={share(c.workDone)} />
      <Figure label="Invoiced" value={formatINRShort(c.invoiced)} hint="Before GST" />
      <Figure label="Received" value={formatINRShort(c.received)} hint="From the client, with GST" />
      <Figure label={c.unbilled < 0 ? "Billed ahead of work" : "Done, not billed"} value={formatINRShort(Math.abs(c.unbilled))} hint="Before GST" />
      <Figure label="Margin" value={formatINRShort(c.margin)} hint={`${c.marginPct !== null ? `${c.marginPct.toFixed(1)}% · ` : ""}invoiced less cost of ${formatINRShort(c.cost)}`} tone={c.margin < 0 ? "red" : undefined} />
    </section>
  );
}

function Financial({ f, c }: { f: NonNullable<ProjectDashboard["financial"]>; c: ProjectDashboard["commercial"] }) {
  const [breakup, setBreakup] = useState(false);
  return (
    <div className="space-y-5">
      {c && c.boqCount > 0 && <Commercial c={c} />}
      <div className="grid gap-3 @xs:grid-cols-2 @2xl:grid-cols-4">
        <Figure label="Sales invoiced" value={formatINRShort(f.salesInvoiced)} hint="All sales invoices, with GST" />
        <Figure
          label="Cost to date"
          value={formatINRShort(f.expense)}
          hint={f.expensePct !== null ? `${f.expensePct.toFixed(1)}% of the estimated budget` : "No estimated budget set"}
          tone={f.expensePct !== null && f.expensePct > 100 ? "red" : undefined}
        />
        <Figure label="Money in" value={formatINRShort(f.moneyIn)} hint={`Paid out ${formatINRShort(f.moneyOut)}`} />
        <div className="rounded-2xl border border-line bg-white p-3 shadow-xs @md:p-4">
          <p className="text-xs font-medium text-muted">Net cash position</p>
          <p className={cn("num mt-1.5 text-xl font-semibold tracking-tight @3xl:text-2xl", f.netPosition < 0 && "text-red-700")}>{formatINRShort(f.netPosition)}</p>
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
          <p className="mt-3 text-xs text-muted">This project’s entries only. Parties’ opening balances belong to no project; Finance includes them.</p>
        </Card>
      )}

      <ChartCard
        title="Cost by cost code"
        subtitle="Approved purchase bills, site expenses and salaries."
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
              ["Ongoing", t.ongoing],
              ["Late", t.delayed],
              ["Not started", t.notStarted],
            ] as const
          ).map(([label, n]) => (
            <div key={label} className="rounded-lg bg-surface px-3 py-2">
              <dt className="text-xs text-muted">{label}</dt>
              <dd className={cn("num text-lg font-semibold", label === "Late" && n > 0 && "text-red-700")}>{n}</dd>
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

      <div>
        <Card className="p-5">
          <h3 className="flex items-center gap-2 text-sm font-semibold">
            <ImageIcon className="h-4 w-4 text-muted" /> Recent photos
          </h3>
          {o.photos.length ? (
            <ul className="mt-3 grid grid-cols-4 gap-2 sm:grid-cols-6 lg:grid-cols-8">
              {o.photos.map((ph) => (
                <li key={ph.id}>
                  <a href={ph.url} target="_blank" rel="noreferrer" title={`${ph.name} · ${ph.source} · ${formatDate(ph.createdAt)}`}>
                    <img src={ph.url} alt={ph.name} className="aspect-square w-full rounded-md border border-line object-cover" />
                  </a>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-3 text-sm text-muted">Photos from progress entries and Files appear here.</p>
          )}
        </Card>
      </div>
    </div>
  );
}

function Figure({ label, value, hint, tone }: { label: string; value: string; hint?: string; tone?: "red" }) {
  return (
    <div className="rounded-2xl border border-line bg-white p-3 shadow-xs @md:p-4">
      <p className="text-xs font-medium text-muted">{label}</p>
      <p className={cn("num mt-1.5 text-xl font-semibold tracking-tight @3xl:text-2xl", tone === "red" && "text-red-700")}>{value}</p>
      {hint && <p className="mt-0.5 text-xs text-muted">{hint}</p>}
    </div>
  );
}

function Stat({ label, icon, children }: { label: string; icon: ReactNode; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 py-2 @xl:block @xl:px-5 @xl:py-0">
      <p className="flex items-center gap-2 text-[13px] font-medium text-brand-100">
        {icon} {label}
      </p>
      <div className="num wrap-anywhere @xl:mt-2">{children}</div>
    </div>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex justify-between gap-4">
      <dt className="text-muted">{label}</dt>
      <dd className="text-right wrap-anywhere text-text">{children}</dd>
    </div>
  );
}
