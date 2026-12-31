import {
  Building2,
  CalendarDays,
  FileBarChart2,
  IndianRupee,
  LayoutDashboard,
  Library,
  Settings,
  Stamp,
  Truck,
  Wallet,
} from "lucide-react";
import { can, type MeCompany, type ModuleKey } from "@offsite/shared";

export interface NavItem {
  label: string;
  href: string;
  icon: typeof Building2;
  module: ModuleKey;
  badge?: "approvals";
}

/** The sidebar, also used by the breadcrumbs and quick-jump. */
export const NAV: { group?: string; items: NavItem[] }[] = [
  {
    items: [
      { label: "Dashboard", href: "dashboard", icon: LayoutDashboard, module: "dashboard" },
      { label: "Approvals", href: "approvals", icon: Stamp, module: "approvalInbox", badge: "approvals" },
      { label: "Reports", href: "reports", icon: FileBarChart2, module: "reports" },
    ],
  },
  {
    group: "Operations",
    items: [
      { label: "Projects", href: "projects", icon: Building2, module: "project" },
      { label: "Team Schedule", href: "team-schedule", icon: CalendarDays, module: "teamSchedule" },
      { label: "Equipment", href: "equipment", icon: Truck, module: "equipment" },
      { label: "Library", href: "library", icon: Library, module: "project" },
    ],
  },
  {
    group: "Financials",
    items: [
      { label: "Finance", href: "finance", icon: Wallet, module: "companyFinance" },
      { label: "Payroll", href: "payroll", icon: IndianRupee, module: "payroll" },
    ],
  },
  { group: "Admin", items: [{ label: "Settings", href: "settings", icon: Settings, module: "settings" }] },
];

export const allowed = (c: MeCompany, m: NavItem["module"], href = "projects") =>
  c.role.isAdmin || can(c.role.permissions, m, "view") || (m === "project" && href === "projects" && !!Object.keys(c.projectSections ?? {}).length);

export const NAV_ITEMS = NAV.flatMap((s) => s.items);

/** "team-schedule" → "Team schedule" for path segments that aren't in the nav. */
export const segmentLabel = (seg: string) => {
  const known = NAV_ITEMS.find((i) => i.href === seg);
  if (known) return known.label;
  const words = seg.replace(/-/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
};
