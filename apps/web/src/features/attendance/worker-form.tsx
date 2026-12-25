"use client";

import { useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { toast } from "sonner";
import { Plus } from "lucide-react";
import { TRADES, workerSchema, type WorkerInput } from "@offsite/shared";
import { api } from "@/lib/api";
import { useCompanyId, usePermission } from "@/lib/company";
import { handleFormError } from "@/lib/forms";
import { Field, Input } from "@/components/ui/form";
import { SearchSelect } from "@/components/ui/search-select";
import { pickable, useParties } from "@/features/parties/api";
import { PartyFormDrawer } from "@/features/parties/party-form";
import { useInvalidateAttendance, type Worker } from "./api";

/**
 * Worker fields. Rendered as a <form id={formId}>; put the submit button anywhere with form={formId}.
 * New workers are added to `projectId` when it's given.
 */
export function WorkerForm({
  formId,
  worker,
  projectId,
  onSaved,
  onSubmittingChange,
}: {
  formId: string;
  worker?: Worker;
  projectId?: string;
  onSaved: (w: Worker) => void;
  onSubmittingChange?: (busy: boolean) => void;
}) {
  const companyId = useCompanyId();
  const invalidate = useInvalidateAttendance();
  const contractors = useParties("labour_contractor");
  // Creating a party needs finance "create" on the API.
  const canAddParty = usePermission("finance", "create");
  const [newContractor, setNewContractor] = useState(false);

  const form = useForm({
    resolver: zodResolver(workerSchema),
    defaultValues: (worker
      ? {
          name: worker.name,
          phone: worker.phone ?? "",
          trade: worker.trade ?? "",
          partyId: worker.contractor?.id ?? "",
          dailyWage: String(worker.dailyWage),
          overtimeRate: String(worker.overtimeRate),
          projectId: "",
        }
      : { name: "", phone: "", trade: "", partyId: "", dailyWage: "", overtimeRate: "", projectId: projectId ?? "" }) satisfies WorkerInput,
  });
  const { errors } = form.formState;
  const r = form.register;
  // Controlled so a contractor created here gets selected once the list refetches.
  const partyId = useWatch({ control: form.control, name: "partyId" }) ?? "";

  const onSubmit = form.handleSubmit(async (values) => {
    onSubmittingChange?.(true);
    try {
      const saved = await api<Worker>(worker ? `/companies/${companyId}/workers/${worker.id}` : `/companies/${companyId}/workers`, {
        method: worker ? "PATCH" : "POST",
        version: worker?.version,
        body: values,
      });
      await invalidate();
      toast.success(worker ? "Worker updated" : `${saved.name} added`);
      onSaved(saved);
    } catch (err) {
      handleFormError(err, form.setError);
    } finally {
      onSubmittingChange?.(false);
    }
  });

  return (
    <>
      <form id={formId} onSubmit={onSubmit} className="grid grid-cols-2 gap-4" noValidate>
        <Field label="Full name" required error={errors.name?.message} className="col-span-2">
          {(p) => <Input {...p} placeholder="e.g. Ram Singh" {...r("name")} />}
        </Field>
        <Field label="Phone" error={errors.phone?.message}>
          {(p) => <Input {...p} type="tel" {...r("phone")} />}
        </Field>
        <Field label="Trade" error={errors.trade?.message} hint="Pick or type your own">
          {(p) => (
            <>
              <Input {...p} list={`${formId}-trades`} placeholder="Mason" {...r("trade")} />
              <datalist id={`${formId}-trades`}>
                {TRADES.map((t) => (
                  <option key={t} value={t} />
                ))}
              </datalist>
            </>
          )}
        </Field>
        <Field label="Labour contractor" error={errors.partyId?.message} className="col-span-2">
          {(p) => (
            <div className="flex gap-2">
              <SearchSelect
                {...p}
                value={partyId}
                onChange={(v) => form.setValue("partyId", v, { shouldDirty: true, shouldValidate: form.formState.isSubmitted })}
                placeholder="Direct (no contractor)"
                searchPlaceholder="Search contractors"
                options={[{ value: "", label: "Direct (no contractor)" }, ...pickable(contractors.data, partyId).map((c) => ({ value: c.id, label: c.name }))]}
                className="flex-1"
              />
              {canAddParty && (
                <button
                  type="button"
                  onClick={() => setNewContractor(true)}
                  className="inline-flex shrink-0 items-center gap-1 rounded-md border border-line px-2.5 text-[13px] text-text hover:bg-surface"
                >
                  <Plus className="h-3.5 w-3.5" /> New
                </button>
              )}
            </div>
          )}
        </Field>
        <Field label="Daily wage (₹)" required error={errors.dailyWage?.message}>
          {(p) => <Input {...p} inputMode="decimal" placeholder="700" {...r("dailyWage")} />}
        </Field>
        <Field label="Overtime rate (₹/hour)" error={errors.overtimeRate?.message}>
          {(p) => <Input {...p} inputMode="decimal" placeholder="0" {...r("overtimeRate")} />}
        </Field>
      </form>
      <PartyFormDrawer
        open={newContractor}
        onClose={() => setNewContractor(false)}
        defaultType="labour_contractor"
        lockType
        onSaved={(p) => form.setValue("partyId", p.id, { shouldDirty: true })}
      />
    </>
  );
}
