import {
  ArrowRightLeft,
  BanknoteArrowDown,
  BanknoteArrowUp,
  Eraser,
  FileMinus,
  FilePlus,
  FileText,
  HardHat,
  Package,
  Receipt,
  Tractor,
  Truck,
  Undo2,
  Wallet,
  type LucideIcon,
} from "lucide-react";
import { OTHER_PARTY_LABEL, type TransactionKind } from "@offsite/shared";
import { formatDate, formatDay } from "@/lib/format";
import { cn } from "@/lib/utils";
import { entryLabel, shownType, type Transaction } from "./api";

const ICONS: Record<TransactionKind | "material" | "subcontract" | "equipment" | "material_sale", LucideIcon> = {
  material: Truck,
  subcontract: HardHat,
  equipment: Tractor,
  material_sale: Package,
  payment_in: BanknoteArrowDown,
  payment_out: BanknoteArrowUp,
  expense: Receipt,
  purchase: Receipt,
  sales_invoice: FileText,
  salary: Wallet,
  salary_advance: Wallet,
  material_return: Undo2,
  material_transfer: Truck,
  debit_note: FileMinus,
  credit_note: FilePlus,
  party_payment: ArrowRightLeft,
  write_off_payable: Eraser,
  write_off_receivable: Eraser,
};

function iconOf(t: Transaction): keyof typeof ICONS {
  if (t.type === "purchase") {
    if (t.isMaterial) return "material";
    if (t.workOrderId) return "subcontract";
    if (t.equipment) return "equipment";
  }
  if (t.type === "sales_invoice" && t.isMaterial) return "material_sale";
  return shownType(t);
}

/** The entry's date over an icon of its kind, in the app's blue. Which way the money went shows on the amount. */
export function EntryTile({ entry }: { entry: Transaction }) {
  const Icon = ICONS[iconOf(entry)];
  const day = formatDay(entry.date);
  return (
    <span title={formatDate(entry.date)} className="block w-14 overflow-hidden rounded-lg bg-brand-50 text-center text-brand-700">
      <span className={cn("num block bg-brand-100 py-0.5 leading-4 font-semibold whitespace-nowrap text-brand-800", day.length > 7 ? "text-[10px]" : "text-[11px]")}>{day}</span>
      <span className="flex h-7 items-center justify-center">
        <Icon className="h-4.5 w-4.5" aria-hidden />
      </span>
    </span>
  );
}

/** Who the entry is with. Entries with nobody named, such as salaries, go by what they are. */
export function entryName(t: Transaction) {
  if (t.type === "party_payment") return `${t.chargedTo?.name ?? "—"} → ${t.party?.name ?? "—"}`;
  if (t.myType) return t.createdByName ?? "Company (office)";
  return t.party?.name ?? (t.otherParty ? OTHER_PARTY_LABEL : entryLabel(t));
}

/** What it was for, in one line: the note, or the machine and the first item. */
export function entryDetails(t: Transaction) {
  if (t.notes) return t.notes;
  const [first, ...rest] = t.items;
  return [t.equipment?.name, first && `${first.description}${rest.length ? ` +${rest.length} more` : ""}`].filter(Boolean).join(" · ");
}
