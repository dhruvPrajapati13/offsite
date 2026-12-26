"use client";

import { useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { toast } from "sonner";
import { CheckCircle2, Trash2 } from "lucide-react";
import {
  markPaidSchema,
  OTHER_PARTY_LABEL,
  partyTypeLabel,
  PAYMENT_MODES,
  PAYMENT_MODE_LABELS,
  PAYMENT_REQUEST_STATUS_LABELS,
  paymentRequestSchema,
  type MarkPaidInput,
  type PaymentRequestInput,
  type PaymentRequestStatus,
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
import { paymentRequestsBase, useAccountOptions, useInvalidateFinance, usePaymentRequest, useProjectOptions } from "./api";

export const REQUEST_TONE: Record<PaymentRequestStatus, "amber" | "blue" | "red" | "green"> = {
  pending: "amber",
  approved: "blue",
  rejected: "red",
  paid: "green",
};

function todayIso() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** A request raised on a project, or from one of its purchase bills. */
export interface PaymentRequestPrefill {
  projectId: string;
  billId?: string;
  partyId?: string;
  amount?: number;
  purpose?: string;
}

/** Raise a payment request. Mounts fresh on each open. */
export function PaymentRequestFormDrawer(props: { open: boolean; onClose: () => void; onSaved?: (id: string) => void; prefill?: PaymentRequestPrefill }) {
  return props.open ? <PaymentRequestForm {...props} /> : null;
}

function PaymentRequestForm({ onClose, onSaved, prefill }: { onClose: () => void; onSaved?: (id: string) => void; prefill?: PaymentRequestPrefill }) {
  const companyId = useCompanyId();
  const canOffice = usePermission("companyFinance", "create");
  const invalidate = useInvalidateFinance();
  const projects = useProjectOptions(!prefill);
  const parties = useParties();
  const costCodes = useMasters("cost-codes");
  const [files, setFiles] = useState<FileDto[]>([]);
  const form = useForm({
    resolver: zodResolver(paymentRequestSchema),
    defaultValues: {
      amount: prefill?.amount ? String(prefill.amount) : "",
      purpose: prefill?.purpose ?? "",
      projectId: prefill?.projectId ?? "",
      partyId: prefill?.partyId ?? "",
      otherParty: false,
      costCodeId: "",
      billId: prefill?.billId ?? "",
      neededBy: "",
      attachmentIds: [],
    } satisfies PaymentRequestInput,
  });
  const { errors, isSubmitting } = form.formState;
  const r = form.register;
  const [projectId, partyId, otherParty] = useWatch({ control: form.control, name: ["projectId", "partyId", "otherParty"] });

  const onSubmit = form.handleSubmit(async (values) => {
    try {
      const saved = await api<{ id: string; status: string }>(`/companies/${companyId}/finance/payment-requests`, {
        method: "POST",
        body: { ...values, neededBy: form.getValues("neededBy") || null, attachmentIds: files.map((f) => f.id) },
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
        <Field label="Amount (₹)" required error={errors.amount?.message}>
          {(p) => <Input {...p} inputMode="decimal" placeholder="0" {...r("amount")} />}
        </Field>
        <Field label="Needed by" error={errors.neededBy?.message}>
          {(p) => <Input {...p} type="date" min={todayIso()} {...r("neededBy")} />}
        </Field>
        <Field label="What is it for?" required error={errors.purpose?.message} className="col-span-2">
          {(p) => <Textarea {...p} rows={2} placeholder="e.g. Advance for 25 cum river sand" {...r("purpose")} />}
        </Field>
        {/* Raised on a project, it stays on that project. */}
        {!prefill && (
          <Field label="Project" error={errors.projectId?.message} className="col-span-2">
            {(p) => (
              <Select {...p} {...r("projectId", { onChange: () => setFiles([]) })}>
                {canOffice && <option value="">Company (office)</option>}
                {projects.data?.map((pr) => (
                  <option key={pr.id} value={pr.id}>
                    {pr.name}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        )}
        <Field label="Pay to" error={errors.partyId?.message} hint="Leave empty for site cash">
          {(p) => (
            <SearchSelect
              {...p}
              value={otherParty ? OTHER_PARTY : partyId ?? ""}
              placeholder="No party"
              searchPlaceholder="Search parties"
              options={[
                { value: "", label: "No party" },
                { value: OTHER_PARTY, label: `${OTHER_PARTY_LABEL} (one-day workers etc.)` },
                ...pickable(parties.data, partyId as string).map((pt) => ({ value: pt.id, label: pt.name, hint: partyTypeLabel(pt) })),
              ]}
              onChange={(v) => {
                const other = v === OTHER_PARTY;
                form.setValue("otherParty", other, { shouldDirty: true });
                form.setValue("partyId", other ? "" : v, { shouldDirty: true, shouldValidate: form.formState.isSubmitted });
              }}
            />
          )}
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
        <div className="col-span-2">
          <p className="mb-1.5 text-[13px] font-medium">Attachments</p>
          <AttachmentPicker companyId={companyId} projectId={projectId || null} value={files} onChange={setFiles} label="Attach a quote or bill" />
        </div>
        <button type="submit" hidden />
      </form>
    </Drawer>
  );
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
        title="Payment request"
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
              <Badge tone={REQUEST_TONE[r.status]}>
                {r.status === "pending" && r.waitingOn ? `Awaiting ${r.waitingOn}` : PAYMENT_REQUEST_STATUS_LABELS[r.status]}
              </Badge>
              <p className="num text-2xl font-semibold">{formatINR(r.amount, true)}</p>
            </div>
            <p className="whitespace-pre-wrap text-base">{r.purpose}</p>
            <dl className="grid grid-cols-2 gap-x-6 gap-y-3">
              <Item label="Project">{r.project?.name ?? "Company (office)"}</Item>
              <Item label="Pay to">{r.party ? `${r.party.name} (${partyTypeLabel(r.party)})` : r.otherParty ? OTHER_PARTY_LABEL : "—"}</Item>
              <Item label="Cost code">{r.costCode ? `${r.costCode.code} · ${r.costCode.name}` : "—"}</Item>
              <Item label="Needed by">{formatDate(r.neededBy)}</Item>
              {r.status === "paid" && <Item label="Paid on">{formatDate(r.paidAt)}</Item>}
            </dl>
            {r.attachments.length > 0 && (
              <div>
                <h3 className="mb-2 text-xs font-medium text-muted">Attachments</h3>
                <AttachmentList files={r.attachments} />
              </div>
            )}
            {paying && r.status === "approved" && <PayForm requestId={r.id} amount={r.amount} onDone={() => setPaying(false)} />}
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
function PayForm({ requestId, amount, onDone }: { requestId: string; amount: number; onDone: () => void }) {
  const companyId = useCompanyId();
  const invalidate = useInvalidateFinance();
  const accounts = useAccountOptions();
  const form = useForm({
    resolver: zodResolver(markPaidSchema),
    defaultValues: { date: todayIso(), accountId: "", paymentMode: "bank_transfer", reference: "" } satisfies MarkPaidInput,
  });
  const { errors, isSubmitting } = form.formState;
  const r = form.register;

  const onSubmit = form.handleSubmit(async (values) => {
    try {
      await api(`/companies/${companyId}/finance/payment-requests/${requestId}/pay`, { method: "POST", body: { ...values, date: form.getValues("date") } });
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
      {!accounts.isLoading && !accounts.data?.length ? (
        <p className="text-muted">Add a bank or cash account in Finance › Accounts first.</p>
      ) : (
        <div className="grid grid-cols-2 gap-4">
          <Field label="Paid from" required error={errors.accountId?.message}>
            {(p) => (
              <Select {...p} {...r("accountId")}>
                <option value="">Pick an account</option>
                {accounts.data?.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </Select>
            )}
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
