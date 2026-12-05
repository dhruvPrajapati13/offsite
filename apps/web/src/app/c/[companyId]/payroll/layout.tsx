"use client";

import Link from "next/link";
import { useParams, usePathname } from "next/navigation";
import { cn } from "@/lib/utils";
import { PageHeader } from "@/components/ui/misc";
import { RequirePermission } from "@/components/common/guard";

const TABS = [
  { href: "", label: "Payroll runs" },
  { href: "/salaries", label: "Salary setup" },
  { href: "/advances", label: "Advances" },
  { href: "/contractors", label: "Labour contractors" },
  { href: "/setup", label: "Salary templates" },
];

export default function PayrollLayout({ children }: { children: React.ReactNode }) {
  const { companyId } = useParams<{ companyId: string }>();
  const pathname = usePathname();
  const base = `/c/${companyId}/payroll`;
  return (
    <RequirePermission module="payroll">
      <PageHeader title="Payroll" description="Turn attendance into pay: monthly runs, advances, payslips and labour bills" />
      <nav className="-mt-1 mb-5 flex gap-1 overflow-x-auto border-b border-line" aria-label="Payroll sections">
        {TABS.map((t) => {
          const href = `${base}${t.href}`;
          const active = t.href ? pathname.startsWith(href) : pathname === base || pathname.startsWith(`${base}/runs`);
          return (
            <Link
              key={t.href}
              href={href}
              aria-current={active ? "page" : undefined}
              className={cn(
                "-mb-px whitespace-nowrap border-b-2 px-3 pb-2.5 pt-1 text-sm transition-colors",
                active ? "border-brand-600 font-medium text-brand-700" : "border-transparent text-muted hover:text-text",
              )}
            >
              {t.label}
            </Link>
          );
        })}
      </nav>
      {children}
    </RequirePermission>
  );
}
