"use client";

import Link from "next/link";
import { useParams, usePathname } from "next/navigation";
import { ArrowUpRight, Building2, History, ListChecks, Ruler, ShieldCheck, SlidersHorizontal, Users } from "lucide-react";
import { useCompany, usePermission } from "@/lib/company";
import { SectionLinks } from "@/components/layout/section-links";
import { PageHeader } from "@/components/ui/misc";
import { RequirePermission } from "@/components/common/guard";

const SECTIONS: { slug: string; label: string; icon: typeof Users; adminOnly?: boolean }[] = [
  { slug: "company", label: "Company", icon: Building2 },
  { slug: "team", label: "Team & access", icon: Users },
  { slug: "roles", label: "Roles & permissions", icon: ShieldCheck },
  { slug: "masters", label: "Cost codes & units", icon: Ruler },
  { slug: "approvals", label: "Multi-level approval", icon: ListChecks },
  { slug: "workflow-controls", label: "Workflow controls", icon: SlidersHorizontal, adminOnly: true },
  { slug: "activity", label: "Activity log", icon: History, adminOnly: true },
];
/** Set up inside their own sections, linked here so they're easy to find. */
function RelatedSettings({ companyId }: { companyId: string }) {
  const canSchedule = usePermission("teamSchedule");
  const canPay = usePermission("payroll");
  const canFinance = usePermission("companyFinance");
  const links = [
    { visible: canSchedule, href: "team-schedule/setup", label: "Shifts, leave & holidays" },
    { visible: canPay, href: "payroll/setup", label: "Salary templates" },
    { visible: canFinance, href: "finance/accounts", label: "Bank & cash accounts" },
  ].filter((link) => link.visible);
  if (!links.length) return null;
  return (
    <div className="mt-3 border-t border-line p-2">
      <p className="px-1 pt-2 pb-1 text-xs font-medium text-muted">Related settings</p>
      {links.map((l) => (
        <Link key={l.href} href={`/c/${companyId}/${l.href}`} className="flex items-center justify-between gap-2 rounded-lg px-1 py-2 text-[13px] text-text-2 hover:text-brand-700">
          {l.label} <ArrowUpRight size={14} aria-hidden />
        </Link>
      ))}
    </div>
  );
}

export default function SettingsLayout({ children }: { children: React.ReactNode }) {
  const { companyId } = useParams<{ companyId: string }>();
  const pathname = usePathname();
  const base = `/c/${companyId}/settings`;
  const isAdmin = useCompany()?.role.isAdmin;
  const sections = SECTIONS.filter((s) => !s.adminOnly || isAdmin);
  return (
    <RequirePermission module="settings">
      <PageHeader title="Settings" description="Company profile, people, roles and master lists" />
      <div className="xl:hidden">
        <SectionLinks title="Settings" base={base} sections={sections} />
      </div>
      <div className="flex items-start gap-6">
        <nav className="hidden w-60 shrink-0 rounded-2xl border border-line bg-white p-2 shadow-sm xl:block" aria-label="Settings sections">
          {sections.map(({ slug, label, icon: Icon }) => {
            const href = `${base}/${slug}`;
            return (
              <Link
                key={slug}
                href={href}
                aria-current={pathname.startsWith(href) ? "page" : undefined}
                className="flex items-center gap-2 rounded-lg px-3 py-3 text-sm text-muted hover:bg-surface hover:text-text aria-[current=page]:bg-brand-50 aria-[current=page]:font-semibold aria-[current=page]:text-brand-700"
              >
                <Icon size={16} aria-hidden /> {label}
              </Link>
            );
          })}
          <RelatedSettings companyId={companyId} />
        </nav>
        <div className="min-w-0 flex-1">{children}</div>
      </div>
    </RequirePermission>
  );
}
