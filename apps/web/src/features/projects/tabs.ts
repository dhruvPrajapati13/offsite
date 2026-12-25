import type { ModuleKey } from "@offsite/shared";
import { useCompany } from "@/lib/company";

/** A section shows only to roles that may view its module; the others need just the project. */
export const PROJECT_TABS = [
  { slug: "dashboard", label: "Overview" },
  { slug: "design", label: "Design" },
  { slug: "boq", label: "BOQ", module: "boq" },
  { slug: "party", label: "Party" },
  { slug: "transaction", label: "Transactions" },
  { slug: "task", label: "Tasks" },
  { slug: "todo", label: "To do" },
  { slug: "attendance", label: "Attendance" },
  { slug: "material", label: "Material" },
  { slug: "purchase-orders", label: "Purchase orders", module: "purchasing" },
  { slug: "subcontracts", label: "Subcontracts", module: "subcontracts" },
  { slug: "equipment", label: "Equipment", module: "equipment" },
  { slug: "files", label: "Files" },
  { slug: "settings", label: "Settings" },
] as const satisfies readonly { slug: string; label: string; module?: ModuleKey }[];

export function useProjectTabs() {
  const role = useCompany()?.role;
  return PROJECT_TABS.filter((t) => !("module" in t) || role?.isAdmin || role?.permissions[t.module]?.includes("view"));
}
