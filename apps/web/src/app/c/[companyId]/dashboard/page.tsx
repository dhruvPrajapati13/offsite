import { ComingSoon } from "@/components/common/coming-soon";

export default function DashboardPage() {
  return (
    <ComingSoon
      title="Dashboard"
      description="Company-wide view of projects, money, people and pending work"
      milestone="Milestone 4"
      features={[
        "KPI cards: approvals, to-dos, receivables, payables, net cash",
        "Cash in vs cash out over time",
        "Expense by type and by cost code",
        "Payables vs receivables",
        "Salary expense by staff type",
        "Attendance trend and project progress",
      ]}
    />
  );
}
