export const PROJECT_TABS = [
  { slug: "dashboard", label: "Overview" },
  { slug: "design", label: "Design" },
  { slug: "boq", label: "BOQ" },
  { slug: "party", label: "Party" },
  { slug: "transaction", label: "Transactions" },
  { slug: "todo", label: "To Do" },
  { slug: "task", label: "Tasks" },
  { slug: "attendance", label: "Attendance" },
  { slug: "material", label: "Material" },
  { slug: "files", label: "Files" },
  { slug: "settings", label: "Settings" },
] as const;

/** Tabs still to be built, shown as "Under construction". */
export const UPCOMING_TABS: Record<string, { milestone: string; features: string[] }> = {
  boq: {
    milestone: "a later release",
    features: ["Grouped BOQ items with L × W × H measurements", "Import from Excel", "Budget by cost code", "Payment milestones", "RA bills against BOQ", "Link tasks to BOQ items"],
  },
};
