import type { TransactionType } from "@offsite/shared";

/** What can be entered from "+ Transaction". */
export type EntryKind =
  | "payment_in" | "payment_out" | "debit_note" | "credit_note" | "party_payment"
  | "sales_invoice" | "material_sale" | "proforma"
  | "material_purchase" | "material_return" | "material_transfer" | "subcontract_bill" | "other_expense" | "equipment_expense"
  | "journal" | "i_paid" | "i_received";

interface EntryOption {
  kind: EntryKind;
  label: string;
  hint?: string;
  /** What it needs besides the right to enter money. */
  needs?: "projectEdit" | "moneyEdit" | "subcontracts" | "equipment";
}

export const ENTRY_GROUPS: { title: string; items: EntryOption[] }[] = [
  {
    title: "Payments",
    items: [
      { kind: "payment_in", label: "Payment in", hint: "Money received, e.g. from the client" },
      { kind: "payment_out", label: "Payment out", hint: "Money paid to a vendor or contractor" },
      { kind: "debit_note", label: "Debit note", hint: "Lowers a vendor or subcontractor bill" },
      { kind: "credit_note", label: "Credit note", hint: "Lowers an invoice to the client" },
      { kind: "party_payment", label: "Party to party", hint: "One party paid another directly" },
    ],
  },
  {
    title: "Sales",
    items: [
      { kind: "sales_invoice", label: "Sales invoice", hint: "Bill raised to the client" },
      { kind: "material_sale", label: "Material sale", hint: "Material sold from site stock" },
      { kind: "proforma", label: "Proforma invoice", hint: "Shown to the client first; not in any balance" },
    ],
  },
  {
    title: "Expenses",
    items: [
      { kind: "material_purchase", label: "Material purchase", hint: "Vendor bill for material received or bought" },
      { kind: "material_return", label: "Material return", hint: "Material sent back to the vendor" },
      { kind: "material_transfer", label: "Material transfer", hint: "Material sent to another project", needs: "projectEdit" },
      { kind: "subcontract_bill", label: "Subcontract bill", hint: "Measured work billed on a work order", needs: "subcontracts" },
      { kind: "other_expense", label: "Other expense", hint: "A bill to pay now or later" },
      { kind: "equipment_expense", label: "Equipment expense", hint: "Hire, fuel or repair of a machine", needs: "equipment" },
    ],
  },
  {
    title: "Other",
    items: [
      { kind: "journal", label: "Journal entry", hint: "Write off what is left on a bill or invoice", needs: "moneyEdit" },
      { kind: "i_paid", label: "I paid", hint: "Paid on the spot, at site or office" },
      { kind: "i_received", label: "I received", hint: "A party gave you money" },
    ],
  },
];

/** What a Supervisor enters: the site's expenses, and their own money. */
export const SITE_GROUPS: { title: string; items: EntryOption[] }[] = [
  {
    title: "Expense",
    items: [
      { kind: "material_purchase", label: "Material purchase" },
      { kind: "material_return", label: "Material return" },
      { kind: "material_transfer", label: "Material transfer", needs: "projectEdit" },
      { kind: "other_expense", label: "Other expense" },
      { kind: "equipment_expense", label: "Equipment expense", needs: "equipment" },
    ],
  },
  { title: "My account", items: [{ kind: "i_paid", label: "I paid" }, { kind: "i_received", label: "I received" }] },
];

/** What only a project can have. Entered from company Finance, the project is picked first. */
export const PROJECT_ONLY: readonly EntryKind[] = ["material_purchase", "material_return", "material_transfer", "material_sale", "proforma", "subcontract_bill"];

/** Entries saved by the transaction form itself, by type. */
export const FORM_TYPES: Partial<Record<EntryKind, TransactionType>> = {
  payment_in: "payment_in",
  payment_out: "payment_out",
  debit_note: "debit_note",
  credit_note: "credit_note",
  sales_invoice: "sales_invoice",
  other_expense: "purchase",
  equipment_expense: "purchase",
};
