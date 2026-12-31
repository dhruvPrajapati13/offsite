const inr = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 });
const inrPrecise = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", minimumFractionDigits: 2 });

/** ₹1,84,58,263 (Indian digit grouping). */
export function formatINR(value: number | null | undefined, precise = false) {
  if (value === null || value === undefined || Number.isNaN(value)) return "—";
  return (precise ? inrPrecise : inr).format(value);
}

/** ₹1,84,500, with paise only when there are any. */
export const formatMoney = (value: number | null | undefined) => formatINR(value, !!value && !Number.isInteger(value));

/** Short form for cards: ₹4.85 Cr, ₹23.5 L, ₹9,800. */
export function formatINRShort(value: number | null | undefined) {
  if (value === null || value === undefined) return "—";
  const abs = Math.abs(value);
  const sign = value < 0 ? "-" : "";
  if (abs >= 1e7) return `${sign}₹${trim(abs / 1e7)} Cr`;
  if (abs >= 1e5) return `${sign}₹${trim(abs / 1e5)} L`;
  return formatINR(value);
}
const trim = (n: number) => n.toFixed(2).replace(/\.?0+$/, "");

const dateFmt = new Intl.DateTimeFormat("en-IN", { day: "2-digit", month: "short", year: "numeric" });

/** 27 Nov 2026 */
export function formatDate(value: string | Date | null | undefined) {
  if (!value) return "—";
  const d = typeof value === "string" ? new Date(value.length === 10 ? `${value}T00:00:00` : value) : value;
  return Number.isNaN(d.getTime()) ? "—" : dateFmt.format(d);
}

const dayFmt = new Intl.DateTimeFormat("en-IN", { day: "2-digit", month: "short" });

/** 27 Nov, or 27 Nov 25 in another year. */
export function formatDay(value: string) {
  const d = new Date(value.length === 10 ? `${value}T00:00:00` : value);
  if (Number.isNaN(d.getTime())) return "—";
  return d.getFullYear() === new Date().getFullYear() ? dayFmt.format(d) : `${dayFmt.format(d)} ${String(d.getFullYear()).slice(2)}`;
}

export function formatFileSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
