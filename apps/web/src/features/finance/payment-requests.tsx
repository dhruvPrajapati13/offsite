"use client";

import { useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { toast } from "sonner";
import { CheckCircle2, Trash2 } from "lucide-react";
import {
  BANK_MODES,
  markPaidSchema,
  OTHER_PARTY_LABEL,
  partyTypeLabel,
  PAYMENT_MODES,
  PAYMENT_MODE_LABELS,
  PAYMENT_REQUEST_KIND_LABELS,
  PAYMENT_REQUEST_KINDS,
  PAYMENT_REQUEST_PARTY_TYPES,
  paymentRequestSchema,
  REQUEST_APPROVAL_LABELS,
  REQUEST_SETTLEMENT_LABELS,
  type MarkPaidInput,
  type PaymentRequestInput,
  type PaymentRequestKind,
  type PurchaseOrderRow,
  type WorkOrderRow,
} from "@offsite/shared";
import { api } from "@/lib/api";
import { useCompany, useCompanyId, usePermission } from "@/lib/company";
import { formatDate, formatINR } from "@/lib/format";
import { handleFormError } from "@/lib/forms";
import { Button } from "@/components/ui/button";
import { Field, Input, Select, Textarea } from "@/components/ui/form";
import { SearchSelect } from "@/components/ui/search-select";
import { ConfirmDialog, Drawer } from "@/components/ui/overlay";
import { Badge, ErrorState, Spinner } from "@/components/ui/misc";
import { useMasters } from "@/features/settings/api";
import { OTHER_PARTY, pickable, useParties } from "@/features/parties/api";
import { ApprovalPanel } from "@/features/approvals/components";
import { HistoryPanel } from "@/features/audit/history";
import { AttachmentList, AttachmentPicker, type FileDto } from "@/features/site/attachments";
import { useBoqs } from "@/features/boq/api";
import { usePurchaseOrders, useWorkOrders } from "@/features/orders/api";
import { useOpenBills } from "@/features/transactions/api";
import { AccountSelect } from "./account-select";
import { paymentRequestsBase, useAccountOptions, useInvalidateFinance, usePaymentRequest, useProjectOptions, type PaymentRequestDetail, type PaymentRequestRow } from "./api";

const APPROVAL_TONE = { pending: "amber", approved: "blue", rejected: "red" } as const;

function todayIso() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** A request raised on a project, or from one of its purchase bills. */
export interface PaymentRequestPrefill {
  projectId: string;
  kind?: PaymentRequestKind;
  billId?: string;
  partyId?: string;
  amount?: number;
  purpose?: string;
}

/** Whether the office agreed, and whether it paid. */
export function RequestBadges({ request: r }: { request: Pick<PaymentRequestRow, "approval" | "settlement" | "waitingOn"> }) {
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      <Badge tone={APPROVAL_TONE[r.approval]}>{r.approval === "pending" && r.waitingOn ? `Awaiting ${r.waitingOn}` : REQUEST_APPROVAL_LABELS[r.approval]}</Badge>
      {r.approval === "approved" && <Badge tone={r.settlement === "paid" ? "green" : "amber"}>{REQUEST_SETTLEMENT_LABELS[r.settlement]}</Badge>}
    </span>
  );
}

/** Raise a payment request. Mounts fresh on each open. */
export function PaymentRequestFormDrawer(props: { open: boolean; onClose: () => void; onSaved?: (id: string) => void; prefill?: PaymentRequestPrefill }) {
  return props.open ? <PaymentRequestForm {...props} /> : null;
}

const requestForm = (defaultValues: PaymentRequestInput) => ({ resolver: zodResolver(paymentRequestSchema), defaultValues });

function PaymentRequestForm({ onClose, onSaved, prefill }: { onClose: () => void; onSaved?: (id: string) => void; prefill?: PaymentRequestPrefill }) {
  const companyId = useCompanyId();
  const canOffice = usePermission("companyFinance", "create");
  const allowed: Partial<Record<PaymentRequestKind, boolean>> = { order_advance: usePermission("purchasing"), work_order_advance: usePermission("subcontracts"), boq_advance: usePermission("boq") };
  const invalidate = useInvalidateFinance();
  const projects = useProjectOptions(!prefill);
  const parties = useParties();
  const costCodes = useMasters("cost-codes");
  const [files, setFiles] = useState<FileDto[]>([]);
  const form = useForm(requestForm({
    kind: prefill?.kind ?? "other",
    number: "",
    amount: prefill?.amount ? String(prefill.amount) : "",
    purpose: prefill?.purpose ?? "",
    projectId: prefill?.projectId ?? "",
    partyId: prefill?.partyId ?? "",
    otherParty: false,
    costCodeId: "",
    billId: prefill?.billId ?? "",
    orderId: "",
    workOrderId: "",
    boqId: "",
    neededBy: "",
    paymentMode: "",
    accountId: "",
    notes: "",
    attachmentIds: [],
  }));
  const { errors, isSubmitting } = form.formState;
  const r = form.register;
  const [picked, projectId, partyId, otherParty, billId, orderId, workOrderId, boqId, paymentMode, accountId] = useWatch({
    control: form.control,
    name: ["kind", "projectId", "partyId", "otherParty", "billId", "orderId", "workOrderId", "boqId", "paymentMode", "accountId"],
  });
  const kind = picked ?? "other";
  /** Raised from a bill: what it is for and who gets it are settled. */
  const fixed = !!prefill?.billId;
  const set = (field: "partyId" | "billId" | "orderId" | "workOrderId" | "boqId" | "accountId", value: string) => form.setValue(field, value, { shouldDirty: true, shouldValidate: form.formState.isSubmitted });
  const clearSource = () => (["billId", "orderId", "workOrderId", "boqId"] as const).forEach((f) => form.setValue(f, ""));
  const partyTypes = PAYMENT_REQUEST_PARTY_TYPES[kind];
  const partyList = pickable(parties.data, partyId as string).filter((p) => !partyTypes || partyTypes.includes(p.type));
  const project = (projectId as string) || null;

  const onSubmit = form.handleSubmit(async (values) => {
    try {
      const saved = await api<{ id: string; status: string }>(`/companies/${companyId}/finance/payment-requests`, {
        method: "POST",
        body: { ...values, neededBy: form.getValues("neededBy"), attachmentIds: files.map((f) => f.id) },
      });
      await invalidate();
      toast.success(saved.status === "approved" ? "Request raised and approved" : "Request sent for approval");
      onSaved?.(saved.id);
      onClose();
    } catch (err) {
      handleFormError(err, form.setError);
    }
  });

  return (
    <Drawer
      open
      onClose={onClose}
      title="New payment request"
      description="Ask the office for money. It's approved, then paid from a bank or cash account."
      width="max-w-lg"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={onSubmit} loading={isSubmitting}>
            Send request
          </Button>
        </>
      }
    >
      <form onSubmit={onSubmit} className="grid grid-cols-2 gap-4" noValidate>
        <Field label="Request for" error={errors.kind?.message} className="col-span-2">
          {(p) => (
            <Select
              {...p}
              disabled={fixed}
              value={kind}
              onChange={(e) => {
                const next = e.target.value as PaymentRequestKind;
                form.setValue("kind", next, { shouldDirty: true });
                form.setValue("otherParty", false);
                clearSource();
                const types = PAYMENT_REQUEST_PARTY_TYPES[next];
                if (types && !types.some((t) => t === parties.data?.find((x) => x.id === partyId)?.type)) form.setValue("partyId", "");
                form.clearErrors();
              }}
            >
              {PAYMENT_REQUEST_KINDS.filter((k) => allowed[k] !== false).map((k) => (
                <option key={k} value={k}>
                  {PAYMENT_REQUEST_KIND_LABELS[k]}
                </option>
              ))}
            </Select>
          )}
        </Field>
        {/* Raised on a project, it stays on that project. */}
        {!prefill && (
          <Field label="Project" error={errors.projectId?.message} className="col-span-2">
            {(p) => (
              <Select {...p} {...r("projectId", { onChange: () => { setFiles([]); clearSource(); } })}>
                <option value="">{canOffice ? "Company (office)" : "Pick a project"}</option>
                {projects.data?.map((pr) => (
                  <option key={pr.id} value={pr.id}>
                    {pr.name}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        )}
        {kind === "order_advance" && <SourceField label="Purchase order" error={errors.orderId?.message} projectId={project}>{(p, id) => <OrderSelect {...p} projectId={id} value={orderId ?? ""} onPick={(o) => { set("orderId", o?.id ?? ""); set("partyId", o?.vendor.id ?? ""); }} />}</SourceField>}
        {kind === "work_order_advance" && <SourceField label="Work order" error={errors.workOrderId?.message} projectId={project}>{(p, id) => <WorkOrderSelect {...p} projectId={id} value={workOrderId ?? ""} onPick={(o) => { set("workOrderId", o?.id ?? ""); set("partyId", o?.party.id ?? ""); }} />}</SourceField>}
        {kind === "boq_advance" && <SourceField label="BOQ" error={errors.boqId?.message} projectId={project}>{(p, id) => <BoqSelect {...p} projectId={id} value={boqId ?? ""} onPick={(v) => set("boqId", v)} />}</SourceField>}
        <Field label="Pay to" required={kind !== "other"} error={errors.partyId?.message} hint={kind === "other" ? "Leave empty for site cash" : undefined} className="col-span-2">
          {(p) => (
            <SearchSelect
              {...p}
              disabled={fixed || kind === "order_advance" || kind === "work_order_advance"}
              value={otherParty ? OTHER_PARTY : partyId ?? ""}
              placeholder={kind === "order_advance" || kind === "work_order_advance" ? "From the order" : kind === "other" ? "No party" : "Pick a party"}
              searchPlaceholder="Search parties"
              options={[
                { value: "", label: kind === "other" ? "No party" : "Pick a party" },
                ...(kind === "other" ? [{ value: OTHER_PARTY, label: `${OTHER_PARTY_LABEL} (one-day workers etc.)` }] : []),
                ...partyList.map((pt) => ({ value: pt.id, label: pt.name, hint: partyTypeLabel(pt) })),
              ]}
              onChange={(v) => {
                const other = v === OTHER_PARTY;
                form.setValue("otherParty", other, { shouldDirty: true });
                set("partyId", other ? "" : v);
                if (kind === "bill") form.setValue("billId", "");
              }}
            />
          )}
        </Field>
        {kind === "bill" && !fixed && (
          <Field label="Bill" required error={errors.billId?.message} className="col-span-2">
            {(p) => partyId ? <BillSelect {...p} projectId={project} partyId={partyId as string} value={billId ?? ""} onPick={(bill) => { set("billId", bill?.id ?? ""); if (bill) form.setValue("amount", String(bill.left), { shouldDirty: true, shouldValidate: form.formState.isSubmitted }); }} /> : <Select {...p} disabled><option>Pick the party first</option></Select>}
          </Field>
        )}
        <Field label="Amount (₹)" required error={errors.amount?.message}>
          {(p) => <Input {...p} inputMode="decimal" placeholder="0" {...r("amount")} />}
        </Field>
        <Field label="Due date" required error={errors.neededBy?.message}>
          {(p) => <Input {...p} type="date" min={todayIso()} {...r("neededBy")} />}
        </Field>
        <Field label="What is it for?" required error={errors.purpose?.message} className="col-span-2">
          {(p) => <Textarea {...p} rows={2} placeholder="e.g. Advance for 25 cum river sand" {...r("purpose")} />}
        </Field>
        <Field label="Payment method" error={errors.paymentMode?.message} hint="How you’d like it paid">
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
        <Field label="Pay from" required={BANK_MODES.includes(paymentMode ?? "")} error={errors.accountId?.message}>
          {(p) => <AccountSelect {...p} mode={paymentMode} value={accountId ?? ""} onChange={(v) => set("accountId", v)} />}
        </Field>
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
        <Field label="Request no." error={errors.number?.message}>
          {(p) => <Input {...p} placeholder="Auto (PR-…)" {...r("number")} />}
        </Field>
        <Field label="Notes" error={errors.notes?.message} className="col-span-2">
          {(p) => <Textarea {...p} rows={2} {...r("notes")} />}
        </Field>
        <div className="col-span-2">
          <p className="mb-1.5 text-[13px] font-medium">Attachments</p>
          <AttachmentPicker companyId={companyId} projectId={project} value={files} onChange={setFiles} label="Attach a quote or bill" />
        </div>
        <button type="submit" hidden />
      </form>
    </Drawer>
  );
}

type SelectProps = { id?: string; "aria-invalid"?: boolean; "aria-describedby"?: string };

/** The document the request is raised against; it belongs to a project, so that comes first. */
function SourceField({ label, error, projectId, children }: { label: string; error?: string; projectId: string | null; children: (p: SelectProps, projectId: string) => React.ReactNode }) {
  return (
    <Field label={label} required error={error} className="col-span-2">
      {(p) => projectId ? children(p, projectId) : <Select {...p} disabled><option>Pick the project first</option></Select>}
    </Field>
  );
}

function DocSelect({ rows, loading, empty, value, onChange, ...rest }: SelectProps & { rows: { id: string; label: string }[]; loading: boolean; empty: string; value: string; onChange: (id: string) => void }) {
  return (
    <Select {...rest} value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">{loading ? "Loading…" : rows.length ? "Pick one" : empty}</option>
      {rows.map((o) => (
        <option key={o.id} value={o.id}>
          {o.label}
        </option>
      ))}
    </Select>
  );
}

function OrderSelect({ projectId, value, onPick, ...rest }: SelectProps & { projectId: string; value: string; onPick: (o?: PurchaseOrderRow) => void }) {
  const q = usePurchaseOrders(projectId);
  const rows = (q.data ?? []).filter((o) => o.status === "open" && o.approvalStatus === "approved");
  return <DocSelect {...rest} value={value} loading={q.isLoading} empty="No open purchase orders on this project" rows={rows.map((o) => ({ id: o.id, label: [o.number, o.vendor.name, o.total !== null && formatINR(o.total)].filter(Boolean).join(" · ") }))} onChange={(id) => onPick(rows.find((o) => o.id === id))} />;
}

function WorkOrderSelect({ projectId, value, onPick, ...rest }: SelectProps & { projectId: string; value: string; onPick: (o?: WorkOrderRow) => void }) {
  const q = useWorkOrders(projectId);
  const rows = (q.data ?? []).filter((o) => o.status === "open" && o.approvalStatus === "approved");
  return <DocSelect {...rest} value={value} loading={q.isLoading} empty="No open work orders on this project" rows={rows.map((o) => ({ id: o.id, label: [o.number, o.title, o.party.name].join(" · ") }))} onChange={(id) => onPick(rows.find((o) => o.id === id))} />;
}

function BoqSelect({ projectId, value, onPick, ...rest }: SelectProps & { projectId: string; value: string; onPick: (id: string) => void }) {
  const q = useBoqs(projectId);
  return <DocSelect {...rest} value={value} loading={q.isLoading} empty="No BOQs on this project" rows={(q.data ?? []).map((b) => ({ id: b.id, label: `${b.number} · ${b.title}` }))} onChange={onPick} />;
}

/** The party's bills with something left to ask for. */
function BillSelect({ projectId, partyId, value, onPick, ...rest }: SelectProps & { projectId: string | null; partyId: string; value: string; onPick: (bill?: { id: string; left: number }) => void }) {
  const q = useOpenBills(projectId ? { projectId } : { company: true }, partyId, { type: "purchase" });
  const rows = (q.data ?? []).map((b) => ({ id: b.id, left: Math.round((b.balanceDue - b.requested) * 100) / 100, label: `${b.reference ?? "Bill"} · ${formatDate(b.date)}` })).filter((b) => b.left > 0);
  return <DocSelect {...rest} value={value} loading={q.isLoading} empty="Nothing left to ask for on this party’s bills" rows={rows.map((b) => ({ id: b.id, label: `${b.label} · ${formatINR(b.left, true)} left` }))} onChange={(id) => onPick(rows.find((b) => b.id === id))} />;
}

/** One request: details, approval, and for finance editors "Mark as paid" once approved. */
export function PaymentRequestDrawer({ requestId, projectId, onClose }: { requestId: string | null; /** Opened on this project instead of in company Finance. */ projectId?: string; onClose: () => void }) {
  const companyId = useCompanyId();
  const company = useCompany();
  const canPay = usePermission("companyFinance", "edit");
  const canDeleteAny = usePermission("companyFinance", "delete");
  const invalidate = useInvalidateFinance();
  const q = usePaymentRequest(requestId, projectId);
  const [paying, setPaying] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const r = q.data;
  const mine = !!r && r.requestedById === company?.memberId;
  const canWithdraw = !!r && r.status !== "paid" && (mine || canDeleteAny);

  async function withdraw() {
    if (!r) return;
    setDeleting(true);
    try {
      await api(`${paymentRequestsBase(companyId, projectId)}/${r.id}`, { method: "DELETE" });
      await invalidate();
      toast.success(mine ? "Request withdrawn" : "Request deleted");
      setConfirm(false);
      onClose();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setDeleting(false);
    }
  }

  return (
    <>
      <Drawer
        open={!!requestId}
        onClose={onClose}
        title={r ? `Payment request ${r.number}` : "Payment request"}
        description={r ? `Raised by ${r.requestedByName} · ${formatDate(r.createdAt)}` : undefined}
        width="max-w-xl"
        footer={
          r && (canWithdraw || (canPay && r.status === "approved")) ? (
            <>
              {canWithdraw && (
                <Button variant="outline-danger" onClick={() => setConfirm(true)}>
                  <Trash2 className="h-4 w-4" /> {mine ? "Withdraw" : "Delete"}
                </Button>
              )}
              {canPay && r.status === "approved" && !paying && (
                <Button onClick={() => setPaying(true)}>
                  <CheckCircle2 className="h-4 w-4" /> Mark as paid
                </Button>
              )}
            </>
          ) : undefined
        }
      >
        {q.isLoading ? (
          <Spinner label="Loading request" />
        ) : q.error || !r ? (
          <ErrorState error={q.error} onRetry={() => q.refetch()} />
        ) : (
          <div className="space-y-6 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <RequestBadges request={r} />
              <p className="num text-2xl font-semibold">{formatINR(r.amount, true)}</p>
            </div>
            <p className="whitespace-pre-wrap text-base">{r.purpose}</p>
            <dl className="grid grid-cols-2 gap-x-6 gap-y-3">
              <Item label="Request for">{PAYMENT_REQUEST_KIND_LABELS[r.kind]}</Item>
              {r.source && <Item label={{ bill: "Bill", order: "Purchase order", work_order: "Work order", boq: "BOQ" }[r.source.type]}>{r.source.label}</Item>}
              <Item label="Project">{r.project?.name ?? "Company (office)"}</Item>
              <Item label="Pay to">{r.party ? `${r.party.name} (${partyTypeLabel(r.party)})` : r.otherParty ? OTHER_PARTY_LABEL : "—"}</Item>
              <Item label="Cost code">{r.costCode ? `${r.costCode.code} · ${r.costCode.name}` : "—"}</Item>
              <Item label="Due date">
                <span className={r.settlement === "unpaid" && r.approval !== "rejected" && !!r.neededBy && r.neededBy < todayIso() ? "font-medium text-red-700" : undefined}>{formatDate(r.neededBy)}</span>
              </Item>
              {r.paymentMode && <Item label="Payment method">{PAYMENT_MODE_LABELS[r.paymentMode as keyof typeof PAYMENT_MODE_LABELS] ?? r.paymentMode}</Item>}
              {r.account && <Item label="Pay from">{r.account.name}</Item>}
              {r.status === "paid" && <Item label="Paid on">{formatDate(r.paidAt)}</Item>}
            </dl>
            {r.notes && (
              <div>
                <h3 className="text-xs font-medium text-muted">Notes</h3>
                <p className="mt-1 whitespace-pre-wrap">{r.notes}</p>
              </div>
            )}
            {r.attachments.length > 0 && (
              <div>
                <h3 className="mb-2 text-xs font-medium text-muted">Attachments</h3>
                <AttachmentList files={r.attachments} />
              </div>
            )}
            {paying && r.status === "approved" && <PayForm request={r} onDone={() => setPaying(false)} />}
            <ApprovalPanel docType="payment_request" docId={r.id} alsoInvalidate={[["finance", companyId]]} />
            <HistoryPanel recordId={r.id} />
          </div>
        )}
      </Drawer>
      <ConfirmDialog
        open={confirm}
        onClose={() => setConfirm(false)}
        onConfirm={withdraw}
        loading={deleting}
        danger
        title={mine ? "Withdraw this request?" : "Delete this request?"}
        confirmLabel={mine ? "Withdraw" : "Delete"}
        message="It will be removed, along with its approval."
      />
    </>
  );
}

/** Records the payment: from which account, when, how. Creates a payment out (or an expense with no party or "Others"). */
function PayForm({ request, onDone }: { request: PaymentRequestDetail; onDone: () => void }) {
  const { amount, billDue } = request;
  const companyId = useCompanyId();
  const invalidate = useInvalidateFinance();
  const accounts = useAccountOptions();
  const form = useForm({
    resolver: zodResolver(markPaidSchema),
    // Starts from what the site asked for.
    defaultValues: { date: todayIso(), accountId: request.account?.id ?? "", paymentMode: (request.paymentMode ?? "bank_transfer") as MarkPaidInput["paymentMode"], reference: "", chequeDate: "" } satisfies MarkPaidInput,
  });
  const { errors, isSubmitting } = form.formState;
  const r = form.register;
  const [mode, accountId] = useWatch({ control: form.control, name: ["paymentMode", "accountId"] });

  const onSubmit = form.handleSubmit(async (values) => {
    try {
      await api(`/companies/${companyId}/finance/payment-requests/${request.id}/pay`, { method: "POST", body: { ...values, date: form.getValues("date"), chequeDate: values.paymentMode === "cheque" ? form.getValues("chequeDate") : null } });
      await invalidate();
      toast.success("Marked as paid. The payment is recorded in Transactions.");
      onDone();
    } catch (err) {
      handleFormError(err, form.setError);
    }
  });

  return (
    <form onSubmit={onSubmit} className="space-y-4 rounded-lg border border-brand-200 bg-brand-50/40 p-4" noValidate>
      <h3 className="font-semibold">Pay {formatINR(amount, true)}</h3>
      {billDue !== null && billDue < amount && (
        <p className="text-xs text-amber-800">
          {billDue > 0 ? `Only ${formatINR(billDue, true)} is still due on the bill; the other ${formatINR(amount - billDue, true)} will stay with them as an advance.` : "Nothing is due on the bill any more, so this will stay with them as an advance."}
        </p>
      )}
      {!accounts.isLoading && !accounts.data?.length ? (
        <p className="text-muted">Add a bank or cash account in Finance › Accounts first.</p>
      ) : (
        <div className="grid grid-cols-2 gap-4">
          <Field label="Paid from" required error={errors.accountId?.message}>
            {(p) => <AccountSelect {...p} required mode={mode} value={accountId} onChange={(v) => form.setValue("accountId", v, { shouldDirty: true, shouldValidate: form.formState.isSubmitted })} />}
          </Field>
          <Field label="Date" required error={errors.date?.message}>
            {(p) => <Input {...p} type="date" max={todayIso()} {...r("date")} />}
          </Field>
          <Field label="Mode" error={errors.paymentMode?.message}>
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
          <Field label="Reference" error={errors.reference?.message} hint="UTR, cheque or receipt no.">
            {(p) => <Input {...p} {...r("reference")} />}
          </Field>
          {mode === "cheque" && (
            <Field label="Cheque date" error={errors.chequeDate?.message}>
              {(p) => <Input {...p} type="date" {...r("chequeDate")} />}
            </Field>
          )}
        </div>
      )}
      <div className="flex justify-end gap-2">
        <Button variant="secondary" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" loading={isSubmitting} disabled={!accounts.data?.length}>
          Confirm payment
        </Button>
      </div>
    </form>
  );
}

function Item({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-xs text-muted">{label}</dt>
      <dd className="mt-0.5">{children}</dd>
    </div>
  );
}
