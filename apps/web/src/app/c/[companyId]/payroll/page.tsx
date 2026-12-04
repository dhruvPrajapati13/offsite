import { ComingSoon } from "@/components/common/coming-soon";

export default function PayrollPage() {
  return (
    <ComingSoon
      title="Payroll"
      description="Turn attendance into pay"
      milestone="Milestone 3"
      features={[
        "Salary templates with earnings and deductions",
        "Monthly payroll run from attendance, with review and lock",
        "Advances and recoveries",
        "Labour contractor settlement",
        "Payslips (PDF) for every staff member",
        "Salary payments posted to Finance and charged to projects",
      ]}
    />
  );
}
