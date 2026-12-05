import type { ReportCell, ReportColumnType } from "@offsite/shared";
import { formatDate, formatINR } from "@/lib/format";

const numberFmt = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 3 });

/** How a report cell reads on screen and in print. Empty cells stay empty. */
export function formatCell(type: ReportColumnType, v: ReportCell) {
  if (v === null || v === undefined || v === "") return "";
  if (typeof v === "string" && type !== "date") return v;
  switch (type) {
    case "money":
      return formatINR(Number(v), true);
    case "number":
      return numberFmt.format(Number(v));
    case "percent":
      return `${Number(v).toFixed(1)}%`;
    case "date":
      return formatDate(String(v));
    default:
      return String(v);
  }
}

export const isNumeric = (type: ReportColumnType) => type === "money" || type === "number" || type === "percent";
