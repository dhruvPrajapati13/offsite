"use client";

import { Banknote, IndianRupee, HandCoins, HardHat, Files } from "lucide-react";
import { SectionLinks } from "@/components/layout/section-links";
import { useParams } from "next/navigation";
import { PageHeader } from "@/components/ui/misc";
import { RequirePermission } from "@/components/common/guard";

const TABS = [
  { slug: "", label: "Payroll runs", icon: Banknote },
  { slug: "salaries", label: "Salary setup", icon: IndianRupee },
  { slug: "advances", label: "Advances", icon: HandCoins },
  { slug: "contractors", label: "Labour contractors", icon: HardHat },
  { slug: "setup", label: "Salary templates", icon: Files },
];

export default function PayrollLayout({ children }: { children: React.ReactNode }) {
  const { companyId } = useParams<{ companyId: string }>();
  const base = `/c/${companyId}/payroll`;
  return (
    <RequirePermission module="payroll">
      <PageHeader title="Payroll" description="Manage pay runs, advances, payslips and contractor bills." />
      <SectionLinks title="Payroll" base={base} sections={TABS} />
      {children}
    </RequirePermission>
  );
}
