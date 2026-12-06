"use client";

import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";
import { Download, Eye, FileBarChart2, IndianRupee, ListChecks, Receipt, Scale, ShoppingCart, Truck, Users } from "lucide-react";
import type { ReportCatalogueItem, ReportGroup } from "@offsite/shared";
import { downloadFile } from "@/lib/api";
import { useCompanyId } from "@/lib/company";
import { Button } from "@/components/ui/button";
import { Card, EmptyState, ErrorState, PageHeader, Spinner } from "@/components/ui/misc";
import { RequirePermission } from "@/components/common/guard";
import { useReportCatalogue } from "@/features/reports/api";

const GROUP_ICONS: Record<ReportGroup, typeof Receipt> = {
  sales: Receipt,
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
  return (
    <div>
      <PageHeader title="Reports" description="View any report on screen, download it as Excel, or print it as a PDF" />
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
      ) : (
        <div className="grid gap-5 lg:grid-cols-2">
          {catalogue.data.map((g) => {
            const Icon = GROUP_ICONS[g.group];
            return (
              <Card key={g.group}>
                <h2 className="flex items-center gap-2 border-b border-line px-5 py-3.5 text-sm font-semibold">
                  <Icon className="h-4 w-4 text-muted" aria-hidden /> {g.label}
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
    <li className="flex items-center gap-3 border-b border-line px-5 py-3 last:border-0">
      <Link href={href} className="min-w-0 flex-1 group">
        <p className="text-sm font-medium group-hover:text-brand-700">{r.title}</p>
        <p className="text-xs text-muted">{r.description}</p>
      </Link>
      <Link href={href} className="rounded-md p-2 text-muted hover:bg-surface hover:text-text" aria-label={`View ${r.title}`} title="View">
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
