"use client";

import Link from "next/link";
import { useParams, usePathname } from "next/navigation";
import { cn } from "@/lib/utils";
import { PageHeader } from "@/components/ui/misc";
import { RequirePermission } from "@/components/common/guard";

const TABS = [
  { slug: "", label: "Today" },
  { slug: "roster", label: "Roster" },
  { slug: "leave", label: "Leave" },
  { slug: "register", label: "Register" },
  { slug: "staff", label: "Staff" },
  { slug: "setup", label: "Setup" },
];

export default function TeamScheduleLayout({ children }: { children: React.ReactNode }) {
  const { companyId } = useParams<{ companyId: string }>();
  const pathname = usePathname();
  const root = `/c/${companyId}/team-schedule`;
  return (
    <RequirePermission module="teamSchedule">
      <PageHeader title="Team Schedule" description="Who works where, who turned up, and who is on leave" />
      <nav className="-mt-1 mb-5 flex gap-1 overflow-x-auto border-b border-line" aria-label="Team Schedule sections">
        {TABS.map((t) => {
          const href = t.slug ? `${root}/${t.slug}` : root;
          const active = t.slug ? pathname.startsWith(href) : pathname === root;
          return (
            <Link
              key={t.slug}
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
