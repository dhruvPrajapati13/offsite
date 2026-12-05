"use client";

import { useState } from "react";
import { useFieldArray, useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { toast } from "sonner";
import { Plus, Trash2 } from "lucide-react";
import {
  computeTransactionTotals,
  GST_RATES,
  GST_TYPES,
  ITEMISED_TYPES,
  PARTY_REQUIRED_TYPES,
  PARTY_TYPE_LABELS,
  PAYMENT_MODES,
  PAYMENT_MODE_LABELS,
  TRANSACTION_TYPE_LABELS,
  companyTransactionSchema,
  type CompanyTransactionInput,
  type PartyType,
  type TransactionType,
} from "@offsite/shared";
import { api } from "@/lib/api";
import { useCompanyId } from "@/lib/company";
import { formatINR } from "@/lib/format";
import { handleFormError } from "@/lib/forms";
import { Button } from "@/components/ui/button";
import { Field, Input, Select, Textarea } from "@/components/ui/form";
import { Drawer } from "@/components/ui/overlay";
import { useMasters } from "@/features/settings/api";
import { useParties } from "@/features/parties/api";
import { PartyFormDrawer } from "@/features/parties/party-form";
import { AttachmentPicker, type FileDto } from "@/features/site/attachments";
import { useAccountOptions, useProjectOptions } from "@/features/finance/api";
import { NEW_TITLES, txBase, useInvalidateMoney, type TransactionDetail, type TxScope } from "./api";

/** Party types listed first in the picker for each transaction type. */
const PREFERRED_PARTIES: Record<TransactionType, PartyType[]> = {
  payment_in: ["client"],
  sales_invoice: ["client"],
  purchase: ["vendor", "subcontractor"],
  payment_out: ["vendor", "subcontractor", "labour_contractor"],
  expense: ["vendor", "subcontractor", "labour_contractor"],
};
const COST_CODE_TYPES: TransactionType[] = ["expense", "purchase", "payment_out"];
const MODE_TYPES: TransactionType[] = ["payment_in", "payment_out", "expense"];

function todayIso() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

const emptyItem = { description: "", quantity: "1", unit: "", rate: "" };

function defaults(type: TransactionType, t?: TransactionDetail, projectId?: string): CompanyTransactionInput {
  if (!t) {
    return {
      type,
      projectId: projectId ?? "",
      accountId: "",
      date: todayIso(),
      partyId: "",
      costCodeId: "",
      paymentMode: "",
      reference: "",
      notes: "",
      amount: "",
      gstRate: 0,
      items: ITEMISED_TYPES.includes(type) ? [emptyItem] : [],
      attachmentIds: [],
    };
  }
  return {
    type: t.type as TransactionType,
    projectId: t.project?.id ?? "",
    accountId: t.account?.id ?? "",
    date: t.date,
    partyId: t.party?.id ?? "",
    costCodeId: t.costCodeId ?? "",
    paymentMode: (t.paymentMode ?? "") as CompanyTransactionInput["paymentMode"],
    reference: t.reference ?? "",
    notes: t.notes ?? "",
    amount: ITEMISED_TYPES.includes(t.type as TransactionType) ? "" : String(t.subtotal),
    gstRate: t.gstRate,
    items: t.items.map((i) => ({ description: i.description, quantity: String(i.quantity), unit: i.unit ?? "", rate: String(i.rate) })),
    attachmentIds: [],
  };
}

interface Props {
  /** A project's tab, or company Finance (where a new entry picks its project, or none for office entries). */
  scope: TxScope;
  /** Type for a new transaction; ignored when editing. */
  type: TransactionType | null;
  transaction?: TransactionDetail;
  onClose: () => void;
  onSaved?: (t: TransactionDetail) => void;
}

/** Create or edit a transaction in a drawer. Mounts fresh each time it opens. */
export function TransactionFormDrawer(props: Props) {
  return props.type || props.transaction ? <TransactionForm {...props} /> : null;
}

function TransactionForm({ scope, type: newType, transaction, onClose, onSaved }: Props) {
  const companyId = useCompanyId();
  const type = (transaction?.type ?? newType)! as TransactionType;
  const editing = !!transaction;
  const companyScope = !("projectId" in scope);
  const invalidate = useInvalidateMoney();
  const parties = useParties();
  const costCodes = useMasters("cost-codes");
  const accounts = useAccountOptions();
  const projects = useProjectOptions(companyScope && !editing);
  const [files, setFiles] = useState<FileDto[]>(transaction?.attachments ?? []);
  const [newParty, setNewParty] = useState(false);

  const form = useForm({
    // One schema for both places: a project's tab ignores projectId (the project comes from the URL).
    resolver: zodResolver(companyTransactionSchema),
    defaultValues: defaults(type, transaction, "projectId" in scope ? scope.projectId : undefined),
  });
  const { errors, isSubmitting } = form.formState;
  const r = form.register;
  const items = useFieldArray({ control: form.control, name: "items" });
  const [amount, gstRate, watchedItems, chosenProject] = useWatch({ control: form.control, name: ["amount", "gstRate", "items", "projectId"] });
  // Attachments are uploaded against a project (or the company), so they follow the chosen project.
  const attachProjectId = "projectId" in scope ? scope.projectId : editing ? transaction?.project?.id ?? null : chosenProject || null;

  const itemised = ITEMISED_TYPES.includes(type);
  const hasGst = GST_TYPES.includes(type);
  const rate = Number(gstRate) || 0;
  const totals = computeTransactionTotals({
    type,
    amount: amount as number | string | null | undefined,
    gstRate: rate,
    items: (watchedItems ?? []).map((i) => ({ quantity: i.quantity, rate: i.rate })),
  });

  const preferred = PREFERRED_PARTIES[type];
  const partyList = parties.data ?? [];
  const firstParties = partyList.filter((p) => preferred.includes(p.type));
  const otherParties = partyList.filter((p) => !preferred.includes(p.type));

  const onSubmit = form.handleSubmit(async (values) => {
    try {
      const base = txBase(companyId, scope);
      const body = { ...values, date: form.getValues("date"), attachmentIds: files.map((f) => f.id) };
      const saved = await api<TransactionDetail>(editing ? `${base}/${transaction!.id}` : base, {
        method: editing ? "PATCH" : "POST",
        body,
      });
      await invalidate();
      toast.success(editing ? "Transaction updated" : `${TRANSACTION_TYPE_LABELS[type]} saved`);
      onSaved?.(saved);
      onClose();
    } catch (err) {
      handleFormError(err, form.setError);
    }
  });

  const itemsError = errors.items?.message ?? errors.items?.root?.message;

  return (
    <>
      <Drawer
        open
        onClose={onClose}
        title={editing ? `Edit ${TRANSACTION_TYPE_LABELS[type].toLowerCase()}` : NEW_TITLES[type]}
        width={itemised ? "max-w-3xl" : "max-w-xl"}
        footer={
          <>
            <Button variant="secondary" onClick={onClose}>
              Cancel
            </Button>
            <Button onClick={onSubmit} loading={isSubmitting}>
              {editing ? "Save changes" : "Save"}
            </Button>
          </>
        }
      >
        <form onSubmit={onSubmit} className="space-y-6" noValidate>
          <section className="grid grid-cols-2 gap-4">
            {companyScope && (
              <Field
                label="Project"
                error={errors.projectId?.message}
                className="col-span-2"
                hint={editing ? "The project of an entry can’t be changed" : "Leave as Company for office costs not tied to a site"}
              >
                {(p) => (
                  <Select {...p} disabled={editing} {...r("projectId", { onChange: () => setFiles([]) })}>
                    <option value="">Company (office)</option>
                    {editing && transaction?.project && <option value={transaction.project.id}>{transaction.project.name}</option>}
                    {projects.data?.map((pr) => (
                      <option key={pr.id} value={pr.id}>
                        {pr.name}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
            )}
            <Field label="Date" required error={errors.date?.message}>
              {(p) => <Input {...p} type="date" max={todayIso()} {...r("date")} />}
            </Field>
            <Field label="Reference" error={errors.reference?.message} hint={itemised ? "Bill or invoice number" : "Cheque, UTR or receipt no."}>
              {(p) => <Input {...p} {...r("reference")} />}
            </Field>
            <Field
              label="Party"
              required={PARTY_REQUIRED_TYPES.includes(type)}
              error={errors.partyId?.message}
              className="col-span-2"
            >
              {(p) => (
                <div className="flex gap-2">
                  <Select {...p} {...r("partyId")} className="flex-1">
                    <option value="">{PARTY_REQUIRED_TYPES.includes(type) ? "Pick a party" : "No party"}</option>
                    {firstParties.length > 0 && (
                      <optgroup label={preferred.map((t) => PARTY_TYPE_LABELS[t]).join(" / ")}>
                        {firstParties.map((pt) => (
                          <option key={pt.id} value={pt.id}>
                            {pt.name}
                          </option>
                        ))}
                      </optgroup>
                    )}
                    {otherParties.length > 0 && (
                      <optgroup label="Others">
                        {otherParties.map((pt) => (
                          <option key={pt.id} value={pt.id}>
                            {pt.name} ({PARTY_TYPE_LABELS[pt.type]})
                          </option>
                        ))}
                      </optgroup>
                    )}
                  </Select>
                  <Button variant="secondary" onClick={() => setNewParty(true)}>
                    <Plus className="h-4 w-4" /> New party
                  </Button>
                </div>
              )}
            </Field>
            {COST_CODE_TYPES.includes(type) && (
              <Field label="Cost code" error={errors.costCodeId?.message}>
                {(p) => (
                  <Select {...p} {...r("costCodeId")}>
                    <option value="">None</option>
                    {costCodes.data?.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.code} · {c.name}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
            )}
            {MODE_TYPES.includes(type) && (accounts.data?.length ?? 0) > 0 && (
              <Field label={type === "payment_in" ? "Received in" : "Paid from"} error={errors.accountId?.message} hint="Bank or cash account">
                {(p) => (
                  <Select {...p} {...r("accountId")}>
                    <option value="">Not specified</option>
                    {accounts.data?.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
            )}
            {MODE_TYPES.includes(type) && (
              <Field label="Payment mode" error={errors.paymentMode?.message}>
                {(p) => (
                  <Select {...p} {...r("paymentMode")}>
                    <option value="">Not specified</option>
                    {PAYMENT_MODES.map((m) => (
                      <option key={m} value={m}>
                        {PAYMENT_MODE_LABELS[m]}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
            )}
          </section>

          <section className="space-y-4 border-t border-line pt-5">
            {itemised ? (
              <div>
                <div className="mb-2 flex items-center justify-between">
                  <h3 className="text-[13px] font-medium">Items</h3>
                  <Button variant="secondary" size="sm" onClick={() => items.append(emptyItem)}>
                    <Plus className="h-3.5 w-3.5" /> Add item
                  </Button>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[560px] text-sm">
                    <thead>
                      <tr className="text-left text-xs text-muted">
                        <th className="pb-1.5 font-medium">Description</th>
                        <th className="w-20 pb-1.5 font-medium">Qty</th>
                        <th className="w-20 pb-1.5 font-medium">Unit</th>
                        <th className="w-28 pb-1.5 font-medium">Rate (₹)</th>
                        <th className="w-28 pb-1.5 text-right font-medium">Amount</th>
                        <th className="w-8" />
                      </tr>
                    </thead>
                    <tbody>
                      {items.fields.map((f, i) => {
                        const e = errors.items?.[i];
                        return (
                          <tr key={f.id} className="align-top">
                            <td className="py-1 pr-2">
                              <Input aria-label={`Item ${i + 1} description`} aria-invalid={!!e?.description} {...r(`items.${i}.description`)} />
                              {e?.description && <p className="mt-0.5 text-xs text-red-600">{e.description.message}</p>}
                            </td>
                            <td className="py-1 pr-2">
                              <Input aria-label={`Item ${i + 1} quantity`} inputMode="decimal" aria-invalid={!!e?.quantity} {...r(`items.${i}.quantity`)} />
                              {e?.quantity && <p className="mt-0.5 text-xs text-red-600">{e.quantity.message}</p>}
                            </td>
                            <td className="py-1 pr-2">
                              <Input aria-label={`Item ${i + 1} unit`} {...r(`items.${i}.unit`)} />
                            </td>
                            <td className="py-1 pr-2">
                              <Input aria-label={`Item ${i + 1} rate`} inputMode="decimal" aria-invalid={!!e?.rate} {...r(`items.${i}.rate`)} />
                              {e?.rate && <p className="mt-0.5 text-xs text-red-600">{e.rate.message}</p>}
                            </td>
                            <td className="num py-1 pt-2 text-right">{formatINR(totals.items[i]?.amount ?? 0, true)}</td>
                            <td className="py-1 pl-1">
                              <Button variant="ghost" size="icon" onClick={() => items.remove(i)} aria-label={`Remove item ${i + 1}`} disabled={items.fields.length === 1}>
                                <Trash2 className="h-4 w-4" />
                              </Button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                {itemsError && <p className="mt-1 text-xs text-red-600">{itemsError}</p>}
              </div>
            ) : (
              <Field label={hasGst ? "Amount before GST (₹)" : "Amount (₹)"} required error={errors.amount?.message}>
                {(p) => <Input {...p} inputMode="decimal" placeholder="0" {...r("amount")} />}
              </Field>
            )}

            <div className="grid gap-4 sm:grid-cols-2">
              {hasGst ? (
                <Field label="GST rate" error={errors.gstRate?.message} hint="Split equally into CGST and SGST">
                  {(p) => (
                    <Select {...p} {...r("gstRate")}>
                      {GST_RATES.map((g) => (
                        <option key={g} value={g}>
                          {g === 0 ? "No GST" : `${g}%`}
                        </option>
                      ))}
                    </Select>
                  )}
                </Field>
              ) : (
                <div />
              )}
              <dl className="space-y-1 rounded-lg bg-surface px-4 py-3 text-sm">
                <TotalRow label="Subtotal">{formatINR(totals.subtotal, true)}</TotalRow>
                {hasGst && (
                  <>
                    <TotalRow label={`CGST (${rate / 2}%)`}>{formatINR(totals.cgst, true)}</TotalRow>
                    <TotalRow label={`SGST (${rate / 2}%)`}>{formatINR(totals.sgst, true)}</TotalRow>
                  </>
                )}
                <div className="flex justify-between border-t border-line pt-1.5 font-semibold">
                  <dt>Total</dt>
                  <dd className="num">{formatINR(totals.total, true)}</dd>
                </div>
              </dl>
            </div>
          </section>

          <section className="space-y-4 border-t border-line pt-5">
            <Field label="Notes" error={errors.notes?.message}>
              {(p) => <Textarea {...p} rows={2} {...r("notes")} />}
            </Field>
            <div>
              <p className="mb-1.5 text-[13px] font-medium">Attachments</p>
              <AttachmentPicker companyId={companyId} projectId={attachProjectId} value={files} onChange={setFiles} label="Attach bill or receipt" />
            </div>
          </section>
          <button type="submit" hidden />
        </form>
      </Drawer>
      <PartyFormDrawer
        open={newParty}
        onClose={() => setNewParty(false)}
        defaultType={preferred[0]}
        onSaved={(p) => form.setValue("partyId", p.id, { shouldValidate: true })}
      />
    </>
  );
}

function TotalRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex justify-between text-muted">
      <dt>{label}</dt>
      <dd className="num text-text">{children}</dd>
    </div>
  );
}
