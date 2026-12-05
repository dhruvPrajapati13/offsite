"use client";

import Link from "next/link";
import { useParams, usePathname } from "next/navigation";
import { ShieldAlert } from "lucide-react";
import { usePermission } from "@/lib/company";
import { cn } from "@/lib/utils";
import { Card, EmptyState, PageHeader } from "@/components/ui/misc";

/** Sections, and whether members who can only enter money (finance "create", e.g. site engineers) see them. */
const TABS = [
  { slug: "", label: "Overview", createOnly: false },
  { slug: "transactions", label: "Transactions", createOnly: true },
  { slug: "payment-requests", label: "Payment requests", createOnly: true },
  { slug: "parties", label: "Parties", createOnly: false },
  { slug: "accounts", label: "Bank & cash", createOnly: false },
];

export default function FinanceLayout({ children }: { children: React.ReactNode }) {
  const { companyId } = useParams<{ companyId: string }>();
  const pathname = usePathname();
  const canView = usePermission("finance", "view");
  const canCreate = usePermission("finance", "create");
  const base = `/c/${companyId}/finance`;

  if (!canView && !canCreate) {
    return (
      <Card>
        <EmptyState icon={<ShieldAlert className="h-5 w-5" />} title="You don't have access to this">
          Ask your company Admin to update your role if you need it.
        </EmptyState>
      </Card>
    );
  }

  return (
    <div>
      <PageHeader title="Finance" description="Money across all projects and the office" />
      <nav className="-mt-1 mb-5 flex gap-1 overflow-x-auto border-b border-line" aria-label="Finance sections">
        {TABS.filter((t) => canView || t.createOnly).map((t) => {
          const href = t.slug ? `${base}/${t.slug}` : base;
          const active = t.slug ? pathname.startsWith(href) : pathname === base;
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
    </div>
  );
}
