"use client";

import Link from "next/link";
import { ChevronRight, FileText } from "lucide-react";
import { useCompanyId } from "@/lib/company";
import { formatINR } from "@/lib/format";
import { Card, Spinner } from "@/components/ui/misc";
import { useMyPayslips } from "./api";

/** The signed-in member's payslips from approved and paid payroll runs. */
export function MyPayslipsCard() {
  const companyId = useCompanyId();
  const slips = useMyPayslips();
  return (
    <Card>
      <div className="flex items-center gap-2 border-b border-line px-5 py-3.5">
        <FileText className="h-4 w-4 text-muted" />
        <h2 className="text-sm font-semibold">My payslips</h2>
      </div>
      {slips.isLoading ? (
        <Spinner label="Loading payslips" />
      ) : !slips.data?.length ? (
        <p className="px-5 py-6 text-sm text-muted">Your payslips appear here once a payroll run is approved.</p>
      ) : (
        <ul>
          {slips.data.map((p) => (
            <li key={p.id} className="border-b border-line last:border-0">
              <Link href={`/c/${companyId}/me/payslips/${p.id}`} className="flex items-center justify-between gap-3 px-5 py-3 hover:bg-surface/70">
                <span>
                  <span className="block text-sm font-medium">{p.monthLabel}</span>
                  <span className="block text-xs text-muted">{p.status === "paid" ? "Paid" : "Approved, payment due"}</span>
                </span>
                <span className="flex items-center gap-2">
                  <span className="num text-sm font-semibold">{formatINR(p.net)}</span>
                  <ChevronRight className="h-4 w-4 text-muted" />
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
