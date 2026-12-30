"use client";

import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";
import { ClipboardList, Download, Eye, FileBarChart2, IndianRupee, ListChecks, Receipt, Scale, Search, ShoppingCart, Truck, Users, X } from "lucide-react";
import type { ReportCatalogueItem, ReportGroup } from "@offsite/shared";
import { downloadFile } from "@/lib/api";
import { useCompanyId } from "@/lib/company";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/form";
import { Card, EmptyState, ErrorState, PageHeader, Spinner } from "@/components/ui/misc";
import { RequirePermission } from "@/components/common/guard";
import { useReportCatalogue } from "@/features/reports/api";

const GROUP_ICONS: Record<ReportGroup, typeof Receipt> = {
  sales: Receipt,
  boq: ClipboardList,
  payments: IndianRupee,
  progress: ListChecks,
  purchase: ShoppingCart,
  parties: Scale,
  materials: Truck,
  team: Users,
};

export default function ReportsPage() {
  return (
    <RequirePermission module="reports">
      <Reports />
    </RequirePermission>
  );
}

function Reports() {
  const catalogue = useReportCatalogue();
  const [search, setSearch] = useState("");
  const term = search.trim().toLowerCase();
  const groups = catalogue.data?.map((group) => ({
    ...group,
    reports: group.reports.filter((report) =>
      [group.label, report.title, report.description].some((field) => field.toLowerCase().includes(term)),
    ),
  })).filter((group) => group.reports.length);
  return (
    <div>
      <PageHeader
        title="Reports"
        description="View reports, export to Excel or print as PDF."
        actions={!!catalogue.data?.length && (
          <div className="relative w-72 max-w-full phone:w-full">
            <Search className="pointer-events-none absolute top-3 left-3 size-4 text-muted" aria-hidden />
            <Input
              aria-label="Search reports"
              placeholder="Search reports…"
              value={search}
              className="px-9"
              onChange={(event) => setSearch(event.target.value)}
            />
            {search && (
              <button type="button" onClick={() => setSearch("")} aria-label="Clear search" className="absolute top-1 right-1 rounded-md p-2 phone:p-2.5 text-muted hover:bg-surface">
                <X size={16} />
              </button>
            )}
          </div>
        )}
      />
      {catalogue.isLoading ? (
        <Spinner label="Loading reports" />
      ) : catalogue.error ? (
        <ErrorState error={catalogue.error} onRetry={() => catalogue.refetch()} />
      ) : !catalogue.data?.length ? (
        <Card>
          <EmptyState icon={<FileBarChart2 className="h-5 w-5" />} title="No reports for your role">
            Reports follow your access to Finance, Projects, Team Schedule and Payroll. Ask your Admin if you need more.
          </EmptyState>
        </Card>
      ) : !groups?.length ? (
        <Card>
          <EmptyState title="No matching reports" icon={<Search />} action={
            <Button variant="secondary" onClick={() => setSearch("")}>Show all reports</Button>
          }>
            Try a different report name or category.
          </EmptyState>
        </Card>
      ) : (
        <div className="grid items-start gap-5 lg:grid-cols-2">
          {groups.map((g) => {
            const Icon = GROUP_ICONS[g.group];
            return (
              <Card key={g.group}>
                <h2 className="flex items-center gap-3 border-b border-line px-4 py-4 text-base font-semibold sm:px-5">
                  <span className="rounded-lg bg-brand-50 p-2 text-brand-700"><Icon size={18} aria-hidden /></span>
                  {g.label}
                  <span className="num ml-auto text-sm font-medium text-muted">{g.reports.length}</span>
                </h2>
                <ul>
                  {g.reports.map((r) => (
                    <ReportRow key={r.key} report={r} />
                  ))}
                </ul>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}

function ReportRow({ report: r }: { report: ReportCatalogueItem }) {
  const companyId = useCompanyId();
  const [busy, setBusy] = useState(false);
  const href = `/c/${companyId}/reports/${r.key}`;
  // Reports that need a choice first (a party, an account) are downloaded from their own page.
  const needsChoice = r.required.length > 0;
  return (
    <li className="flex items-center gap-1 border-b border-line px-4 py-3 last:rounded-b-2xl last:border-0 hover:bg-surface/70 sm:gap-3 sm:px-5">
      <Link href={href} className="min-w-0 flex-1 group">
        <p className="text-sm font-medium group-hover:text-brand-700">{r.title}</p>
        <p className="mt-0.5 text-xs leading-5 text-muted">{r.description}</p>
      </Link>
      <Link href={href} className="rounded-md p-2 text-muted hover:bg-surface hover:text-text phone:hidden" aria-label={`View ${r.title}`} title="View">
        <Eye className="h-4 w-4" />
      </Link>
      <Button
        variant="ghost"
        size="icon"
        aria-label={`Download ${r.title} as Excel`}
        title={needsChoice ? "Open the report to choose what to include" : "Download Excel (default period)"}
        disabled={needsChoice}
        loading={busy}
        onClick={async () => {
          setBusy(true);
          try {
            await downloadFile(`/companies/${companyId}/reports/${r.key}/export`, `${r.key}.xlsx`);
          } catch (e) {
            toast.error((e as Error).message);
          } finally {
            setBusy(false);
          }
        }}
      >
        {!busy && <Download className="h-4 w-4" />}
      </Button>
    </li>
  );
}
