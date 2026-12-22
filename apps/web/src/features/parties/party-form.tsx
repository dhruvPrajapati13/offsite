"use client";

import { useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { z } from "zod";
import { zodResolver } from "@hookform/resolvers/zod";
import { toast } from "sonner";
import { Upload } from "lucide-react";
import { PARTY_TYPES, PARTY_TYPE_LABELS, partySchema, STAFF_PARTY_TYPES, type PartyInput, type PartyType } from "@offsite/shared";
import { api } from "@/lib/api";
import { useCompanyId } from "@/lib/company";
import { handleFormError } from "@/lib/forms";
import { joinPhone, PHONE_CODES, splitPhone } from "@/lib/phone";
import { Button } from "@/components/ui/button";
import { Field, Input, Select, Textarea } from "@/components/ui/form";
import { ErrorState, Spinner } from "@/components/ui/misc";
import { Drawer } from "@/components/ui/overlay";
import { AutoNumberField } from "@/components/common/auto-number-field";
import { MoreDetails } from "@/components/common/more-details";
import { useDirectory, useMasters, useRoleOptions } from "@/features/settings/api";
import { AttachmentPicker, type FileDto } from "@/features/site/attachments";
import { useInvalidateParties, useNextPartyCode, usePartyDetail, type Party, type PartyDetail } from "./api";

interface Props {
  open: boolean;
  onClose: () => void;
  party?: Party;
  /** Pre-selects (and for a new party, fixes) the type, e.g. labour_contractor from Attendance. */
  defaultType?: PartyType;
  lockType?: boolean;
  onSaved?: (p: Party) => void;
}

const ROLE_PREFIX = "role:";

/** Create or edit a party (client, supplier, contractor, staff, worker or a company role). Mounts fresh on each open. */
export function PartyFormDrawer({ party, ...props }: Props) {
  if (!props.open) return null;
  return party ? <EditParty {...props} partyId={party.id} /> : <PartyForm {...props} />;
}

/** Loads the whole party first: lists leave out its Aadhaar, PAN and their scans. */
function EditParty({ partyId, ...props }: Omit<Props, "party"> & { partyId: string }) {
  const q = usePartyDetail(partyId);
  if (q.data) return <PartyForm {...props} party={q.data} />;
  return (
    <Drawer open onClose={props.onClose} title="Edit party" width="max-w-lg">
      {q.error ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : <Spinner label="Loading party" />}
    </Drawer>
  );
}

function PartyForm({ open, onClose, party, defaultType, lockType, onSaved }: Omit<Props, "party"> & { party?: PartyDetail }) {
  const companyId = useCompanyId();
  const invalidate = useInvalidateParties();
  const opening = Number(party?.openingBalance ?? 0);
  // The opening balance is typed as an amount plus which way it runs; stored signed (positive = they owe the company).
  const [side, setSide] = useState<"plus" | "minus">(opening < 0 ? "minus" : "plus");
  const savedPhone = splitPhone(party?.phone);
  const [phoneCode, setPhoneCode] = useState(savedPhone.code);
  const [addressOpen, setAddressOpen] = useState(!!party?.address);
  const [aadhaarFiles, setAadhaarFiles] = useState<FileDto[]>(party?.aadhaarFiles ?? []);
  const [panFiles, setPanFiles] = useState<FileDto[]>(party?.panFiles ?? []);
  const [moreOpen, setMoreOpen] = useState(!!party && (!!party.gstin || !!opening));
  const form = useForm({
    resolver: zodResolver(partySchema.extend({
      phone: z.preprocess((number: string) => joinPhone(phoneCode, number), partySchema.shape.phone),
    })),
    defaultValues: {
      // A new party starts with no type picked; the form asks for one.
      type: (party?.type ?? defaultType ?? "") as PartyType,
      name: party?.name ?? "",
      phone: savedPhone.number,
      email: party?.email ?? "",
      gstin: party?.gstin ?? "",
      address: party?.address ?? "",
      openingBalance: opening ? String(Math.abs(opening)) : "",
      roleId: party?.role?.id ?? "",
      // A plain staff party or worker keeps matching its login by mobile number.
      memberId: party?.role ? party.memberId ?? "" : "",
      code: party?.code ?? "",
      departmentId: party?.departmentId ?? "",
      joiningDate: party?.joiningDate ?? "",
      aadhaar: party?.aadhaar?.replace(/(\d{4})(?=\d)/g, "$1 ") ?? "",
      pan: party?.pan ?? "",
    } satisfies PartyInput,
  });
  const { errors, isSubmitting } = form.formState;
  const r = form.register;
  const [type, roleId, memberId, code] = useWatch({ control: form.control, name: ["type", "roleId", "memberId", "code"] }) as [PartyType | "", string, string, string];
  const roles = useRoleOptions();
  const directory = useDirectory();
  const departments = useMasters("departments");
  const nextCode = useNextPartyCode(!party?.code);
  // Team members with the picked role, plus the one already linked if their role has changed since.
  const members = (directory.data ?? []).filter((m) => m.roleId === roleId || m.id === memberId);

  /** The type list holds party types and the company's roles; a role is a staff party with that role. */
  function pickType(value: string) {
    const role = value.startsWith(ROLE_PREFIX) ? value.slice(ROLE_PREFIX.length) : "";
    form.setValue("type", role ? "staff" : (value as PartyType), { shouldDirty: true });
    form.setValue("roleId", role, { shouldDirty: true });
    form.setValue("memberId", "", { shouldDirty: true });
    form.clearErrors(["type", "memberId"]);
  }

  /** Links the login and fills in the name, unless another name was typed. */
  function pickMember(id: string) {
    const name = form.getValues("name").trim();
    const before = directory.data?.find((m) => m.id === memberId)?.name;
    const picked = directory.data?.find((m) => m.id === id);
    if (picked && (!name || name === before)) form.setValue("name", picked.name, { shouldDirty: true, shouldValidate: form.formState.isSubmitted });
    form.setValue("memberId", id, { shouldDirty: true });
    form.clearErrors("memberId");
  }

  // The party's own role stays listed while the roles load.
  const roleOptions = roles.data ?? (party?.role ? [party.role] : []);
  const staff = !!type && STAFF_PARTY_TYPES.includes(type);
  const sides =
    type === "client"
      ? { plus: "They owe us (to receive)", minus: "Advance received from them" }
      : { plus: staff ? "With them (advance / petty cash)" : "Advance paid to them", minus: "We owe them (to pay)" };
  const showMore = moreOpen || !!errors.gstin || !!errors.openingBalance;

  const onSubmit = form.handleSubmit(async (values) => {
    try {
      const amount = Math.abs(Number(values.openingBalance) || 0);
      const saved = await api<Party>(party ? `/companies/${companyId}/parties/${party.id}` : `/companies/${companyId}/parties`, {
        method: party ? "PATCH" : "POST",
        body: {
          ...values,
          openingBalance: side === "minus" ? -amount : amount,
          // Someone who has left the company can't stay picked.
          memberId: directory.data && !members.some((m) => m.id === values.memberId) ? null : values.memberId,
          aadhaarFileIds: aadhaarFiles.map((f) => f.id),
          panFileIds: panFiles.map((f) => f.id),
        },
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
      title={party ? "Edit party" : "Add party"}
      width="max-w-lg"
      headerActions={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={onSubmit} loading={isSubmitting}>
            Save
          </Button>
        </>
      }
    >
      <form onSubmit={onSubmit} className="space-y-4" noValidate>
        <Field label="Party name" required error={errors.name?.message}>
          {(p) => <Input {...p} placeholder="Party name" {...r("name")} />}
        </Field>
        <Field label="Phone" error={errors.phone?.message} hint={staff && !memberId ? "Same mobile as their login links them: they see their petty cash" : undefined}>
          {(p) => (
            <div className="flex gap-2">
              <Select aria-label="Country code" className="w-24 shrink-0" value={phoneCode} onChange={(e) => setPhoneCode(e.target.value)}>
                {(PHONE_CODES.includes(phoneCode) ? PHONE_CODES : [phoneCode, ...PHONE_CODES]).map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </Select>
              <Input {...p} type="tel" placeholder="Phone" {...r("phone")} />
            </div>
          )}
        </Field>
        <Field label="Email" error={errors.email?.message}>
          {(p) => <Input {...p} type="email" placeholder="Email" {...r("email")} />}
        </Field>

        {lockType && !party ? (
          <p className="text-sm">
            <span className="text-muted">Party type: </span>
            <span className="font-medium">{PARTY_TYPE_LABELS[defaultType ?? "vendor"]}</span>
          </p>
        ) : (
          <Field label="Party type" required error={errors.type?.message}>
            {(p) => (
              <Select {...p} value={roleId ? ROLE_PREFIX + roleId : type} onChange={(e) => pickType(e.target.value)}>
                <option value="" disabled>
                  Select party type
                </option>
                <optgroup label="Party types">
                  {PARTY_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {PARTY_TYPE_LABELS[t]}
                    </option>
                  ))}
                </optgroup>
                {roleOptions.length > 0 && (
                  <optgroup label="Team roles">
                    {roleOptions.map((role) => (
                      <option key={role.id} value={ROLE_PREFIX + role.id}>
                        {role.name}
                      </option>
                    ))}
                  </optgroup>
                )}
              </Select>
            )}
          </Field>
        )}
        {roleId && (
          <Field label="Team member" error={errors.memberId?.message} hint="Links this party to their login, so they see their petty cash">
            {(p) => (
              <Select {...p} value={members.some((m) => m.id === memberId) ? memberId : ""} onChange={(e) => pickMember(e.target.value)}>
                <option value="">{directory.isLoading ? "Loading…" : members.length ? "Not linked to a team member" : "No team members with this role"}</option>
                {members.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                    {m.roleId !== roleId ? ` (${m.roleName})` : ""}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        )}

        {addressOpen || errors.address ? (
          <Field label="Address" error={errors.address?.message}>
            {(p) => <Textarea {...p} rows={2} autoFocus={!party?.address} {...r("address")} />}
          </Field>
        ) : (
          <div className="flex items-center justify-between rounded-lg border border-line-strong/80 px-3 py-1 text-sm">
            <span>Address</span>
            <Button variant="ghost" size="sm" className="-mr-2 text-brand-700" onClick={() => setAddressOpen(true)} aria-label="Add address">
              + Add
            </Button>
          </div>
        )}

        <Field label="Department" error={errors.departmentId?.message}>
          {(p) => (
            <Select {...p} {...r("departmentId")}>
              <option value="">Select department</option>
              {departments.data?.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <AutoNumberField
          label="Party ID"
          error={errors.code?.message}
          value={code}
          suggested={party?.code ?? nextCode.data?.code}
          onChange={(v) => {
            form.setValue("code", v, { shouldDirty: true });
            form.clearErrors("code");
          }}
        />
        <Field label="Date of joining" error={errors.joiningDate?.message}>
          {(p) => <Input {...p} type="date" {...r("joiningDate")} />}
        </Field>
        <IdentityField
          label="Aadhaar"
          error={errors.aadhaar?.message}
          files={aadhaarFiles}
          onFiles={setAadhaarFiles}
          input={(p) => <Input {...p} inputMode="numeric" autoComplete="off" maxLength={14} placeholder="Aadhaar number" {...r("aadhaar")} />}
        />
        <IdentityField
          label="PAN"
          error={errors.pan?.message}
          files={panFiles}
          onFiles={setPanFiles}
          input={(p) => <Input {...p} className="uppercase placeholder:normal-case" autoComplete="off" maxLength={10} placeholder="PAN number" {...r("pan")} />}
        />

        <MoreDetails open={showMore} onToggle={() => setMoreOpen((o) => !o)} summary="GSTIN, opening balance">
          <div className="grid grid-cols-2 gap-4">
            <Field label="GSTIN" error={errors.gstin?.message} className="col-span-2" hint="15 characters, e.g. 23ABCDE1234F1Z5">
              {(p) => <Input {...p} className="uppercase" maxLength={15} {...r("gstin")} />}
            </Field>
            <Field label="Opening balance (₹)" error={errors.openingBalance?.message} hint="Balance brought forward from before Offsite">
              {(p) => <Input {...p} inputMode="decimal" placeholder="0" {...r("openingBalance")} />}
            </Field>
            <Field label="Which way">
              {(p) => (
                <Select {...p} value={side} onChange={(e) => setSide(e.target.value as "plus" | "minus")}>
                  <option value="plus">{sides.plus}</option>
                  <option value="minus">{sides.minus}</option>
                </Select>
              )}
            </Field>
          </div>
        </MoreDetails>
        <button type="submit" hidden />
      </form>
    </Drawer>
  );
}

/** An identity number with an upload button for the card's scan (front and back). */
function IdentityField({
  label,
  error,
  files,
  onFiles,
  input,
}: {
  label: string;
  error?: string;
  files: FileDto[];
  onFiles: (files: FileDto[]) => void;
  input: (p: { id: string; "aria-invalid": boolean; "aria-describedby"?: string }) => React.ReactNode;
}) {
  const companyId = useCompanyId();
  return (
    <Field label={label} error={error}>
      {(p) => (
        <AttachmentPicker
          companyId={companyId}
          value={files}
          onChange={onFiles}
          max={2}
          accept="image/*,application/pdf"
          trigger={(pick, busy, full) => (
            <div className="flex gap-2">
              {input(p)}
              <Button
                variant="secondary"
                className="w-11 shrink-0 justify-center px-0"
                onClick={pick}
                loading={busy}
                disabled={full}
                aria-label={`Upload ${label}`}
                title={full ? "Up to 2 files" : `Upload ${label} (photo or PDF)`}
              >
                {!busy && <Upload className="h-4 w-4 text-brand-700" />}
              </Button>
            </div>
          )}
        />
      )}
    </Field>
  );
}
