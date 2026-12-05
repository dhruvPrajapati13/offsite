"use client";

import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { toast } from "sonner";
import { PARTY_TYPES, PARTY_TYPE_LABELS, partySchema, type PartyInput, type PartyType } from "@offsite/shared";
import { api } from "@/lib/api";
import { useCompanyId } from "@/lib/company";
import { handleFormError } from "@/lib/forms";
import { Button } from "@/components/ui/button";
import { Field, Input, Select, Textarea } from "@/components/ui/form";
import { Drawer } from "@/components/ui/overlay";
import { useInvalidateParties, type Party } from "./api";

interface Props {
  open: boolean;
  onClose: () => void;
  party?: Party;
  /** Pre-selects (and for a new party, fixes) the type, e.g. labour_contractor from Attendance. */
  defaultType?: PartyType;
  lockType?: boolean;
  onSaved?: (p: Party) => void;
}

/** Create or edit a party (client, vendor, subcontractor, labour contractor). Mounts fresh on each open. */
export function PartyFormDrawer(props: Props) {
  return props.open ? <PartyForm {...props} /> : null;
}

function PartyForm({ open, onClose, party, defaultType, lockType, onSaved }: Props) {
  const companyId = useCompanyId();
  const invalidate = useInvalidateParties();
  const form = useForm({
    resolver: zodResolver(partySchema),
    defaultValues: (party
      ? { type: party.type, name: party.name, phone: party.phone ?? "", email: party.email ?? "", gstin: party.gstin ?? "", address: party.address ?? "" }
      : { type: defaultType ?? "vendor", name: "", phone: "", email: "", gstin: "", address: "" }) satisfies PartyInput,
  });
  const { errors, isSubmitting } = form.formState;
  const r = form.register;

  const onSubmit = form.handleSubmit(async (values) => {
    try {
      const saved = await api<Party>(party ? `/companies/${companyId}/parties/${party.id}` : `/companies/${companyId}/parties`, {
        method: party ? "PATCH" : "POST",
        body: values,
      });
      await invalidate();
      toast.success(party ? "Party updated" : `${saved.name} added`);
      onSaved?.(saved);
      onClose();
    } catch (err) {
      handleFormError(err, form.setError);
    }
  });

  return (
    <Drawer
      open={open}
      onClose={onClose}
      title={party ? "Edit party" : "New party"}
      description="Clients, vendors, subcontractors and labour contractors are shared across projects."
      width="max-w-lg"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={onSubmit} loading={isSubmitting}>
            {party ? "Save changes" : "Add party"}
          </Button>
        </>
      }
    >
      <form onSubmit={onSubmit} className="grid grid-cols-2 gap-4" noValidate>
        {lockType && !party ? (
          <p className="col-span-2 text-sm">
            <span className="text-muted">Type: </span>
            <span className="font-medium">{PARTY_TYPE_LABELS[defaultType ?? "vendor"]}</span>
          </p>
        ) : (
          <Field label="Type" required error={errors.type?.message} className="col-span-2">
            {(p) => (
              <Select {...p} {...r("type")}>
                {PARTY_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {PARTY_TYPE_LABELS[t]}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        )}
        <Field label="Name" required error={errors.name?.message} className="col-span-2">
          {(p) => <Input {...p} placeholder="e.g. Shree Cement Traders" {...r("name")} />}
        </Field>
        <Field label="Phone" error={errors.phone?.message}>
          {(p) => <Input {...p} type="tel" {...r("phone")} />}
        </Field>
        <Field label="Email" error={errors.email?.message}>
          {(p) => <Input {...p} type="email" {...r("email")} />}
        </Field>
        <Field label="GSTIN" error={errors.gstin?.message} className="col-span-2" hint="15 characters, e.g. 23ABCDE1234F1Z5">
          {(p) => <Input {...p} className="uppercase" maxLength={15} {...r("gstin")} />}
        </Field>
        <Field label="Address" error={errors.address?.message} className="col-span-2">
          {(p) => <Textarea {...p} rows={2} {...r("address")} />}
        </Field>
        <button type="submit" hidden />
      </form>
    </Drawer>
  );
}
