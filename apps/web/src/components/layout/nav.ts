import {
  Building2,
  CalendarDays,
  FileBarChart2,
  IndianRupee,
  LayoutDashboard,
  Library,
  Settings,
  Stamp,
  UserRound,
  Wallet,
} from "lucide-react";
import { can, type MeCompany, type ModuleKey } from "@offsite/shared";

export interface NavItem {
  label: string;
  href: string;
  icon: typeof Building2;
  /** null: everyone sees it (own work and approvals). */
  module: ModuleKey | null;
  badge?: "approvals";
  alsoFor?: "create";
}

/** The sidebar, also used by the breadcrumbs and quick-jump. */
export const NAV: { group?: string; items: NavItem[] }[] = [
  {
    items: [
      { label: "Dashboard", href: "dashboard", icon: LayoutDashboard, module: "dashboard" },
      { label: "My work", href: "me", icon: UserRound, module: null },
      { label: "Approvals", href: "approvals", icon: Stamp, module: null, badge: "approvals" },
      { label: "Reports", href: "reports", icon: FileBarChart2, module: "reports" },
    ],
  },
  {
    group: "Operations",
    items: [
      { label: "Projects", href: "projects", icon: Building2, module: "project" },
      { label: "Team Schedule", href: "team-schedule", icon: CalendarDays, module: "teamSchedule" },
      { label: "Library", href: "library", icon: Library, module: "project" },
    ],
  },
  {
    group: "Money",
    items: [
      // Site engineers can only add entries and payment requests, which also live under Finance.
      { label: "Finance", href: "finance", icon: Wallet, module: "finance", alsoFor: "create" },
      { label: "Payroll", href: "payroll", icon: IndianRupee, module: "payroll" },
    ],
  },
  { group: "Admin", items: [{ label: "Settings", href: "settings", icon: Settings, module: "settings" }] },
];

export const allowed = (c: MeCompany, m: ModuleKey | null, alsoFor?: "create") =>
  m === null || c.role.isAdmin || can(c.role.permissions, m, "view") || (!!alsoFor && can(c.role.permissions, m, alsoFor));

export const NAV_ITEMS = NAV.flatMap((s) => s.items);

/** "team-schedule" → "Team schedule" for path segments that aren't in the nav. */
export const segmentLabel = (seg: string) => {
  const known = NAV_ITEMS.find((i) => i.href === seg);
  if (known) return known.label;
  const words = seg.replace(/-/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
};
