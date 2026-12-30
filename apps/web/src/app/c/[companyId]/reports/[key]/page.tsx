"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { ArrowLeft, Download, FileBarChart2, Printer } from "lucide-react";
import { reportRangePreset, type ReportCatalogueItem, type ReportResult } from "@offsite/shared";
import { ApiError, downloadFile } from "@/lib/api";
import { useCompanyId } from "@/lib/company";
import { useIsPhone } from "@/lib/use-is-phone";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { FilterBar } from "@/components/ui/filter-bar";
import { Input, Select } from "@/components/ui/form";
import { SearchSelect } from "@/components/ui/search-select";
import { Card, EmptyState, ErrorState, PageHeader, Spinner } from "@/components/ui/misc";
import { RequirePermission } from "@/components/common/guard";
import { reportQueryString, useReport, useReportCatalogue, type ReportFilters } from "@/features/reports/api";
import { formatCell, isNumeric } from "@/features/reports/format";
import { useAccountOptions, useProjectOptions } from "@/features/finance/api";
import { useParties } from "@/features/parties/api";
import { useDirectory } from "@/features/settings/api";

/** Only the report prints: company, title, filters, the table and notes, on landscape A4. */
const PRINT_CSS = `
@media print {
  @page { size: A4 landscape; margin: 10mm; }
  body * { visibility: hidden !important; }
  #report-print, #report-print * { visibility: visible !important; }
  #report-print { position: absolute; inset: 0 auto auto 0; width: 100%; }
  #report-print .report-scroll { overflow: visible !important; max-height: none !important; }
  #report-print table { font-size: 8pt; }
  #report-print thead th { position: static !important; }
}`;

const PRESETS = [
  ["this_month", "This month"],
  ["last_month", "Last month"],
  ["this_quarter", "This quarter"],
  ["this_fy", "This financial year"],
  ["last_fy", "Last financial year"],
] as const;

export default function ReportPage() {
  return (
    <RequirePermission module="reports">
      <Report />
    </RequirePermission>
  );
}

function Report() {
  const { key } = useParams<{ key: string }>();
  const catalogue = useReportCatalogue();
  const info = catalogue.data?.flatMap((g) => g.reports).find((r) => r.key === key);
  if (catalogue.isLoading) return <Spinner label="Loading report" />;
  if (!info) {
    return (
      <Card>
        <EmptyState icon={<FileBarChart2 className="h-5 w-5" />} title="Report not available">
          It doesn’t exist or your role can’t run it.
        </EmptyState>
      </Card>
    );
  }
  return <ReportView info={info} />;
}

function ReportView({ info }: { info: ReportCatalogueItem }) {
  const companyId = useCompanyId();
  const [filters, setFilters] = useState<ReportFilters>({});
  const missing = info.required.filter((f) => !filters[`${f}Id` as keyof ReportFilters]);
  const report = useReport(info.key, filters, missing.length === 0);
  const [downloading, setDownloading] = useState(false);
  const resolved = report.data?.key === info.key ? report.data.filters : undefined;
  // Show the defaults the server used until the person changes something.
  const value = (k: keyof ReportFilters) => filters[k] ?? (resolved?.[k] as string | undefined) ?? "";
  const set = (patch: ReportFilters) =>
    setFilters((f) => ({
      ...f,
      // Pin the current range so changing one end keeps the other.
      ...(info.filters.includes("dateRange") ? { from: f.from ?? resolved?.from, to: f.to ?? resolved?.to } : {}),
      ...patch,
    }));

  const fieldErrors = report.error instanceof ApiError ? report.error.fieldErrors : [];
  return (
    <div>
      <style>{PRINT_CSS}</style>
      <Link href={`/c/${companyId}/reports`} className="mb-3 inline-flex items-center gap-1 text-xs text-muted hover:text-text">
        <ArrowLeft className="h-3.5 w-3.5" /> All reports
      </Link>
      <PageHeader
        title={info.title}
        description={info.description}
        actions={
          <>
            <Button
              variant="secondary"
              className="phone:px-2.5 phone:text-[13px]"
              disabled={!report.data || missing.length > 0}
              loading={downloading}
              onClick={async () => {
                setDownloading(true);
                try {
                  await downloadFile(`/companies/${companyId}/reports/${info.key}/export${reportQueryString(filters)}`, `${info.key}.xlsx`);
                } catch (e) {
                  toast.error((e as Error).message);
                } finally {
                  setDownloading(false);
                }
              }}
            >
              {!downloading && <Download className="h-4 w-4" />} Download Excel
            </Button>
            <Button variant="secondary" className="phone:px-2.5 phone:text-[13px]" disabled={!report.data || missing.length > 0} onClick={() => window.print()}>
              <Printer className="h-4 w-4" /> Print / Save as PDF
            </Button>
          </>
        }
      />

      <FilterRow info={info} value={value} set={set} />
      {fieldErrors.length > 0 && <p className="-mt-2 mb-3 text-xs text-red-600">{fieldErrors[0].message}</p>}

      {missing.length > 0 ? (
        <Card>
          <EmptyState icon={<FileBarChart2 className="h-5 w-5" />} title={`Pick ${missing[0] === "account" ? "an account" : `a ${missing[0]}`} to see this report`}>
            Use the filter above.
          </EmptyState>
        </Card>
      ) : report.isLoading ? (
        <Spinner label="Running report" />
      ) : report.error && !report.data ? (
        <ErrorState error={report.error} onRetry={() => report.refetch()} />
      ) : report.data ? (
        <ReportBody result={report.data} refreshing={report.isFetching} />
      ) : null}
    </div>
  );
}

function FilterRow({ info, value, set }: { info: ReportCatalogueItem; value: (k: keyof ReportFilters) => string; set: (p: ReportFilters) => void }) {
  const has = (f: ReportCatalogueItem["filters"][number]) => info.filters.includes(f);
  const projects = useProjectOptions(has("project"));
  const parties = useParties();
  const accounts = useAccountOptions();
  const people = useDirectory();
  const phone = useIsPhone();
  const from = value("from");
  const to = value("to");
  const preset = PRESETS.find(([p]) => {
    const r = reportRangePreset(p);
    return r.from === from && r.to === to;
  })?.[0];

  const pickers = {
    project: !projects.error && (
      <Labeled key="project" label="Project">
        <Select className="w-56" value={value("projectId")} onChange={(e) => set({ projectId: e.target.value })}>
          <option value="">All projects</option>
          {projects.data?.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </Select>
      </Labeled>
    ),
    party: (
      <Labeled key="party" label="Party">
        <SearchSelect
          className="w-56"
          aria-label="Party"
          value={value("partyId")}
          onChange={(v) => set({ partyId: v })}
          placeholder={info.required.includes("party") ? "Pick a party" : "All parties"}
          searchPlaceholder="Search parties"
          options={[
            { value: "", label: info.required.includes("party") ? "Pick a party" : "All parties" },
            ...(parties.data ?? []).map((p) => ({ value: p.id, label: p.name })),
          ]}
        />
      </Labeled>
    ),
    account: (
      <Labeled key="account" label="Account">
        <Select className="w-52" value={value("accountId")} onChange={(e) => set({ accountId: e.target.value })}>
          <option value="">{info.required.includes("account") ? "Pick an account" : "All accounts"}</option>
          {accounts.data?.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </Select>
      </Labeled>
    ),
    member: (
      <Labeled key="member" label="Person">
        <Select className="w-52" value={value("memberId")} onChange={(e) => set({ memberId: e.target.value })}>
          <option value="">Everyone</option>
          {people.data?.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
            </option>
          ))}
        </Select>
      </Labeled>
    ),
  };
  const shown = (["project", "party", "account", "member"] as const).filter(has);
  // On a phone, a filter the report can't run without stays in view instead of behind the Filters button.
  const inView = phone ? shown.filter((f) => (info.required as string[]).includes(f)) : [];
  const optional = shown.filter((f) => !(info.required as string[]).includes(f));
  const rest = shown.filter((f) => !inView.includes(f));

  return (
    <div className="mb-4 phone:space-y-3">
      {inView.length > 0 && <div className="filter-fields">{inView.map((f) => pickers[f])}</div>}
      <FilterBar
        className="gap-3"
        count={optional.filter((f) => value(`${f}Id`)).length}
        onClear={optional.length ? () => set(Object.fromEntries(optional.map((f) => [`${f}Id`, ""]))) : undefined}
        phoneClear
      >
        {has("dateRange") && (
          <>
            <Labeled label="Period">
              <Select
                className="w-48"
                value={preset ?? "custom"}
                onChange={(e) => e.target.value !== "custom" && set(reportRangePreset(e.target.value as (typeof PRESETS)[number][0]))}
              >
                {PRESETS.map(([k, label]) => (
                  <option key={k} value={k}>
                    {label}
                  </option>
                ))}
                <option value="custom">Custom</option>
              </Select>
            </Labeled>
            <Labeled label="From" className="half">
              <Input type="date" className="w-40" value={from} max={to || undefined} onChange={(e) => e.target.value && set({ from: e.target.value })} />
            </Labeled>
            <Labeled label="To" className="half">
              <Input type="date" className="w-40" value={to} min={from || undefined} onChange={(e) => e.target.value && set({ to: e.target.value })} />
            </Labeled>
          </>
        )}
        {has("asOf") && (
          <Labeled label="As of">
            <Input type="date" className="w-40" value={to} onChange={(e) => e.target.value && set({ to: e.target.value })} />
          </Labeled>
        )}
        {has("month") && (
          <Labeled label="Month">
            <Input type="month" className="w-44" value={value("month")} onChange={(e) => e.target.value && set({ month: e.target.value })} />
          </Labeled>
        )}
        {rest.map((f) => pickers[f])}
      </FilterBar>
    </div>
  );
}

function Labeled({ label, className, children }: { label: string; className?: string; children: React.ReactElement<{ "aria-label"?: string }> }) {
  return (
    <label className={cn("block", className)}>
      <span className="mb-1 block text-xs font-medium text-muted">{label}</span>
      {children}
    </label>
  );
}

function ReportBody({ result: r, refreshing }: { result: ReportResult; refreshing: boolean }) {
  const generated = new Date(r.generatedAt).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" });
  // Many day columns (registers): tighter cells.
  const dense = r.columns.length > 16;
  // A totals row that already names itself (e.g. "Closing balance") doesn't also get "Total".
  const totalsLabelled = !!r.totals && r.columns.some((c) => c.type === "text" && typeof r.totals![c.key] === "string");
  return (
    <div id="report-print" className={cn("transition-opacity", refreshing && "opacity-50")}>
      <div className="mb-3 hidden print:block">
        <p className="text-base font-semibold">{r.companyName}</p>
        <p className="text-lg font-semibold">{r.title}</p>
        <p className="text-xs">{r.filterSummary}</p>
        <p className="text-xs text-muted">Generated {generated}</p>
      </div>
      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-2.5 text-xs text-muted print:hidden">
          <span>{r.filterSummary}</span>
          <span className="num">
            {r.rows.length} {r.rows.length === 1 ? "row" : "rows"}
          </span>
        </div>
        {!r.rows.length ? (
          <EmptyState icon={<FileBarChart2 className="h-5 w-5" />} title="Nothing in this period">
            {r.notes[0]?.startsWith("No ") ? r.notes[0] : "Try a longer period, another project, or clear a filter."}
          </EmptyState>
        ) : (
          <div className="report-scroll max-h-[70vh] overflow-auto">
            <table className={cn("w-full", dense ? "text-xs" : "text-sm")}>
              <thead>
                <tr className="text-left text-xs text-muted">
                  {r.columns.map((c, i) => (
                    <th
                      key={c.key}
                      scope="col"
                      className={cn(
                        "sticky top-0 z-10 whitespace-nowrap border-b border-line bg-white py-2 font-medium",
                        dense ? "px-1.5" : "px-3",
                        isNumeric(c.type) && "text-right",
                        i === 0 && "phone:left-0 phone:z-20",
                      )}
                    >
                      {c.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {r.rows.map((row, i) => (
                  <tr key={i} className="border-b border-line last:border-0 hover:bg-surface/60">
                    {r.columns.map((c, j) => (
                      <td
                        key={c.key}
                        className={cn(
                          "py-1.5 align-top",
                          dense ? "px-1.5" : "px-3",
                          isNumeric(c.type) && "num whitespace-nowrap text-right",
                          c.type === "date" && "whitespace-nowrap",
                          c.type === "text" && !dense && "phone:min-w-32",
                          c.type === "text" && String(row[c.key] ?? "").startsWith("  ") && "pl-6",
                          j === 0 && "phone:sticky phone:left-0 phone:max-w-36 phone:border-r phone:border-line phone:bg-white",
                        )}
                      >
                        {formatCell(c.type, row[c.key])}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
              {r.totals && (
                <tfoot>
                  <tr className="border-t-2 border-line bg-surface/60 font-semibold">
                    {r.columns.map((c, i) => (
                      <td key={c.key} className={cn("py-2", dense ? "px-1.5" : "px-3", isNumeric(c.type) && "num whitespace-nowrap text-right", i === 0 && "phone:sticky phone:left-0 phone:bg-surface")}>
                        {i === 0 && !totalsLabelled ? "Total" : formatCell(c.type, r.totals![c.key])}
                      </td>
                    ))}
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        )}
      </Card>
      {r.notes.length > 0 && (
        <ul className="mt-3 space-y-1 text-xs text-muted">
          {r.notes.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
      )}
    </div>
  );
}
