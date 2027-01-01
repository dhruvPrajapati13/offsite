"use client";

import { useProjectFinanceOnly } from "@/lib/company";
import { Handshake, ArrowRightLeft, FileText, Receipt, Landmark, ChartPie, Wallet } from "lucide-react";
import { SectionLinks } from "@/components/layout/section-links";
import { useParams, usePathname } from "next/navigation";
import { RequirePermission } from "@/components/common/guard";
import { useMyPettyCash } from "@/features/finance/api";
import { PageHeader } from "@/components/ui/misc";

const TABS = [
  { slug: "parties", label: "Party", icon: Handshake },
  { slug: "transactions", label: "Transaction", icon: ArrowRightLeft },
  { slug: "proformas", label: "Proforma", icon: FileText },
  { slug: "payment-requests", label: "Payment requests", icon: Receipt },
  { slug: "accounts", label: "Accounts", icon: Landmark },
  { slug: "overview", label: "Overview", icon: ChartPie },
];
const MY_PETTY_CASH = "my-petty-cash";

export default function FinanceLayout({ children }: { children: React.ReactNode }) {
  return <RequirePermission module="companyFinance"><FinanceWorkspace>{children}</FinanceWorkspace></RequirePermission>;
}

function FinanceWorkspace({ children }: { children: React.ReactNode }) {
  const { companyId } = useParams<{ companyId: string }>();
  const pathname = usePathname();
  const base = `/c/${companyId}/finance`;
  const scoped = useProjectFinanceOnly();
  const mine = useMyPettyCash();
  const holdsPettyCash = (mine.data?.accounts.length ?? 0) > 0;
  const onMyPettyCash = pathname.startsWith(`${base}/${MY_PETTY_CASH}`);

  return (
    <div>
      <PageHeader title="Finance" description={scoped ? "Financial activity for your assigned projects only" : "Money across all projects and the office"} />
      <SectionLinks
        title="Finance"
        base={base}
        sections={[
          ...TABS,
          ...(holdsPettyCash || onMyPettyCash ? [{ slug: MY_PETTY_CASH, label: "My petty cash", icon: Wallet }] : []),
        ]}
      />
      {children}
    </div>
  );
}
