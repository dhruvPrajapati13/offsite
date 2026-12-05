"use client";

import { PageHeader } from "@/components/ui/misc";
import { MyAttendanceCard, MyLeaveCard } from "@/features/team/my-work";
import { MyPayslipsCard } from "@/features/payroll/my-payslips";

/** Everyone's own page: punch in/out, attendance, leave and payslips. Needs no module permission. */
export default function MyWorkPage() {
  return (
    <div>
      <PageHeader title="My work" description="Punch in and out, apply for leave and see your payslips" />
      <div className="grid gap-5 xl:grid-cols-2">
        <div className="space-y-5">
          <MyAttendanceCard />
        </div>
        <div className="space-y-5">
          <MyLeaveCard />
          <MyPayslipsCard />
        </div>
      </div>
    </div>
  );
}
