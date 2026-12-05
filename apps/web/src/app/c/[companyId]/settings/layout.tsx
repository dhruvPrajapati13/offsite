"use client";

import Link from "next/link";
import { useParams, usePathname } from "next/navigation";
import { cn } from "@/lib/utils";
import { PageHeader } from "@/components/ui/misc";
import { RequirePermission } from "@/components/common/guard";

const SECTIONS = [
  { slug: "company", label: "Company" },
  { slug: "team", label: "Team & access" },
  { slug: "roles", label: "Roles & permissions" },
  { slug: "masters", label: "Cost codes & units" },
  { slug: "approvals", label: "Multi-level approval" },
];
/** Set up inside their own sections, linked here so they're easy to find. */
const ELSEWHERE = [
  { href: "team-schedule/setup", label: "Shifts, leave & holidays" },
  { href: "payroll/setup", label: "Salary templates" },
  { href: "finance/accounts", label: "Bank & cash accounts" },
];
const LATER = ["Documents & numbering", "Notification settings"];

export default function SettingsLayout({ children }: { children: React.ReactNode }) {
  const { companyId } = useParams<{ companyId: string }>();
  const pathname = usePathname();
  return (
    <RequirePermission module="settings">
      <PageHeader title="Settings" description="Company profile, people, roles and master lists" />
      <div className="flex flex-col gap-6 lg:flex-row">
        <nav className="flex shrink-0 gap-1 overflow-x-auto lg:w-52 lg:flex-col" aria-label="Settings sections">
          {SECTIONS.map((s) => {
            const href = `/c/${companyId}/settings/${s.slug}`;
            const active = pathname.startsWith(href);
            return (
              <Link
                key={s.slug}
                href={href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "whitespace-nowrap rounded-md px-3 py-2 text-sm",
                  active ? "bg-white font-medium text-brand-700 shadow-xs ring-1 ring-line" : "text-muted hover:bg-white hover:text-text",
                )}
              >
                {s.label}
              </Link>
            );
          })}
          <p className="mt-4 hidden px-3 text-[11px] font-medium text-muted lg:block">In other sections</p>
          {ELSEWHERE.map((l) => (
            <Link key={l.href} href={`/c/${companyId}/${l.href}`} className="hidden whitespace-nowrap rounded-md px-3 py-1.5 text-sm text-muted hover:bg-white hover:text-text lg:block">
              {l.label} →
            </Link>
          ))}
          <p className="mt-4 hidden px-3 text-[11px] font-medium text-muted lg:block">Coming later</p>
          {LATER.map((l) => (
            <span key={l} className="hidden cursor-not-allowed px-3 py-1.5 text-sm text-muted/60 lg:block" title="Planned for a later milestone">
              {l}
            </span>
          ))}
        </nav>
        <div className="min-w-0 flex-1">{children}</div>
      </div>
    </RequirePermission>
  );
}
