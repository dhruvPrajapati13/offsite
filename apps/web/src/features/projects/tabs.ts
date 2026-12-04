export const PROJECT_TABS = [
  { slug: "dashboard", label: "Overview" },
  { slug: "design", label: "Design" },
  { slug: "boq", label: "BOQ" },
  { slug: "party", label: "Party" },
  { slug: "transaction", label: "Transactions" },
  { slug: "todo", label: "To Do" },
  { slug: "task", label: "Tasks" },
  { slug: "attendance", label: "Attendance" },
  { slug: "files", label: "Files" },
  { slug: "settings", label: "Settings" },
] as const;

/** What each unbuilt tab will contain, shown on its placeholder. */
export const UPCOMING_TABS: Record<string, { milestone: string; features: string[] }> = {
  design: {
    milestone: "Milestone 2",
    features: ["Drawing folders and uploads", "Version history (V1, V2…)", "Approval per version", "Pins and threaded comments on drawings"],
  },
  boq: {
    milestone: "Milestone 2",
    features: ["Grouped BOQ items with L × W × H measurements", "Import from Excel", "Budget by cost code", "Payment milestones", "Sales invoices and RA bills"],
  },
  party: {
    milestone: "Milestone 2",
    features: ["Clients, vendors and contractors on this project", "Project-level balance per party", "Party ledger"],
  },
  transaction: {
    milestone: "Milestone 2",
    features: ["Payment in and payment out", "Purchase bills with GST", "Site expenses by cost code", "Settlements and balance due", "Payment requests"],
  },
  todo: {
    milestone: "Milestone 2",
    features: ["Action items with assignee and due date", "Photos and comments", "Company-wide To Do list"],
  },
  task: {
    milestone: "Milestone 2",
    features: ["Work breakdown with planned quantities", "Progress entries with photos", "Dependencies and delay tracking", "Gantt timeline", "Link tasks to BOQ items"],
  },
  attendance: {
    milestone: "Milestone 2",
    features: ["Daily attendance for site staff and labour contractors", "Shifts, overtime and wages", "Bulk marking", "Feeds Team Schedule and Payroll"],
  },
};
