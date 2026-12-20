"use client";

import { CalendarCheck, CalendarRange, CalendarOff, BookOpen, Users, Settings2 } from "lucide-react";
import { SectionLinks } from "@/components/layout/section-links";
import { useParams } from "next/navigation";
import { PageHeader } from "@/components/ui/misc";
import { RequirePermission } from "@/components/common/guard";

const TABS = [
  { slug: "", label: "Today", icon: CalendarCheck },
  { slug: "roster", label: "Roster", icon: CalendarRange },
  { slug: "leave", label: "Leave", icon: CalendarOff },
  { slug: "register", label: "Register", icon: BookOpen },
  { slug: "staff", label: "Staff", icon: Users },
  { slug: "setup", label: "Setup", icon: Settings2 },
];

export default function TeamScheduleLayout({ children }: { children: React.ReactNode }) {
  const { companyId } = useParams<{ companyId: string }>();
  const base = `/c/${companyId}/team-schedule`;
  return (
    <RequirePermission module="teamSchedule">
      <PageHeader title="Team Schedule" description="Track shifts, attendance and leave across your sites." />
      <SectionLinks title="Team Schedule" base={base} sections={TABS} />
      {children}
    </RequirePermission>
  );
}
