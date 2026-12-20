"use client";

import { Handshake, ArrowRightLeft, Receipt, Landmark, ChartPie, ShieldAlert, Wallet } from "lucide-react";
import { SectionLinks } from "@/components/layout/section-links";
import { useParams, usePathname } from "next/navigation";
import { usePermission } from "@/lib/company";
import { useMyPettyCash } from "@/features/finance/api";
import { Card, EmptyState, PageHeader } from "@/components/ui/misc";

/** Sections, and whether members who can only enter money (finance "create", e.g. site engineers) see them. */
const TABS = [
  { slug: "parties", label: "Party", icon: Handshake, createOnly: false },
  { slug: "transactions", label: "Transaction", icon: ArrowRightLeft, createOnly: true },
  { slug: "payment-requests", label: "Payment requests", icon: Receipt, createOnly: true },
  { slug: "accounts", label: "Accounts", icon: Landmark, createOnly: false },
  { slug: "overview", label: "Overview", icon: ChartPie, createOnly: false },
];
const MY_PETTY_CASH = "my-petty-cash";

export default function FinanceLayout({ children }: { children: React.ReactNode }) {
  const { companyId } = useParams<{ companyId: string }>();
  const pathname = usePathname();
  const canView = usePermission("finance", "view");
  const canCreate = usePermission("finance", "create");
  const base = `/c/${companyId}/finance`;
  // Anyone holding petty cash (a staff party linked to their login) sees their own, whatever their Finance access.
  const mine = useMyPettyCash();
  const holdsPettyCash = (mine.data?.accounts.length ?? 0) > 0;
  const onMyPettyCash = pathname.startsWith(`${base}/${MY_PETTY_CASH}`);

  if (!canView && !canCreate && !onMyPettyCash && !holdsPettyCash) {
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
      <SectionLinks
        title="Finance"
        base={base}
        sections={[
          ...TABS.filter((t) => canView || (canCreate && t.createOnly)),
          ...(holdsPettyCash || onMyPettyCash ? [{ slug: MY_PETTY_CASH, label: "My petty cash", icon: Wallet }] : []),
        ]}
      />
      {children}
    </div>
  );
}
