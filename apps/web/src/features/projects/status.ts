import type { ProjectStatus } from "@offsite/shared";

export const statusTone: Record<ProjectStatus, "green" | "amber" | "blue" | "neutral"> = {
  ongoing: "green",
  on_hold: "amber",
  completed: "blue",
  archived: "neutral",
};
