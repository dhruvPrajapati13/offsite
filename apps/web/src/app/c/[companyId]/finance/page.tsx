import { ComingSoon } from "@/components/common/coming-soon";

export default function FinancePage() {
  return (
    <ComingSoon
      title="Finance"
      description="All money across projects and the office"
      milestone="Milestone 3"
      features={[
        "Cash, bank, receivables, payables and net cash position",
        "All transactions across projects with filters",
        "Sales invoices and RA bills with GST and retention",
        "Purchase bills, site expenses and settlements",
        "Payment requests with multi-level approval",
        "Party ledgers and bank/cash accounts",
      ]}
    />
  );
}
