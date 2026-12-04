import { ComingSoon } from "@/components/common/coming-soon";

export default function ReportsPage() {
  return (
    <ComingSoon
      title="Reports"
      description="Filterable reports with PDF and Excel export"
      milestone="Milestone 4"
      features={[
        "Sales: company, item-wise, retention, project-wise",
        "Payments: company payments, bank statement, payment requests",
        "Progress & task: DPR, task, delay, measurement book",
        "Purchase & expense by cost code, budget vs actual",
        "Party ledgers, receivable and payable ageing",
        "Team & payroll: attendance register, salary register",
      ]}
    />
  );
}
