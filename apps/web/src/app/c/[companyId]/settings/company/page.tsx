"use client";

import { useEffect, useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ImagePlus, Trash2 } from "lucide-react";
import { updateCompanySchema, type UpdateCompanyInput } from "@offsite/shared";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useCompanyId, usePermission } from "@/lib/company";
import { handleFormError } from "@/lib/forms";
import { Button } from "@/components/ui/button";
import { Field, Input, Textarea } from "@/components/ui/form";
import { Card, Spinner } from "@/components/ui/misc";
import { useCompanyProfile, type CompanyProfile } from "@/features/settings/api";
import { MasterList } from "@/features/settings/master-list";

export default function CompanySettingsPage() {
  const profile = useCompanyProfile();
  if (!profile.data) return <Spinner />;
  return (
    <div className="space-y-5">
      <ProfileForm profile={profile.data} />
      <Assets profile={profile.data} />
      <div className="grid gap-5 xl:grid-cols-2">
        <MasterList
          kind="branches"
          title="Branches"
          singular="Branch"
          description="Offices or regions your projects belong to"
          fields={[
            { key: "name", label: "Branch name", required: true, placeholder: "Indore HQ" },
            { key: "address", label: "Address" },
          ]}
        />
        <MasterList
          kind="departments"
          title="Departments"
          singular="Department"
          description="Used to group your team"
          fields={[{ key: "name", label: "Department name", required: true, placeholder: "Operations" }]}
        />
      </div>
    </div>
  );
}

function ProfileForm({ profile }: { profile: CompanyProfile }) {
  const companyId = useCompanyId();
  const qc = useQueryClient();
  const { reloadMe } = useAuth();
  const canEdit = usePermission("settings", "edit");
  const toForm = (p: CompanyProfile): UpdateCompanyInput => ({
    name: p.name,
    phone: p.phone ?? "",
    email: p.email ?? "",
    address: p.address ?? "",
    gstin: p.gstin ?? "",
    pan: p.pan ?? "",
  });
  const form = useForm({ resolver: zodResolver(updateCompanySchema), defaultValues: toForm(profile) });
  const { errors, isSubmitting, isDirty } = form.formState;
  useEffect(() => form.reset(toForm(profile)), [profile, form]);

  const onSubmit = form.handleSubmit(async (values) => {
    try {
      const updated = await api<CompanyProfile>(`/companies/${companyId}`, { method: "PATCH", version: profile.version, body: values });
      qc.setQueryData(["company", companyId], updated);
      await reloadMe();
      toast.success("Company details saved");
    } catch (err) {
      handleFormError(err, form.setError);
    }
  });

  return (
    <Card className="p-5">
      <div className="mb-4 flex items-center justify-between">
        <div>
          <h2 className="text-sm font-semibold">Company details</h2>
          <p className="mt-0.5 text-xs text-muted">
            Shown on invoices, payslips and reports · {profile.seatsUsed} of {profile.seatLimit} seats used
          </p>
        </div>
      </div>
      <form onSubmit={onSubmit} className="grid gap-4 sm:grid-cols-2" noValidate>
        <fieldset disabled={!canEdit} className="contents">
          <Field label="Company name" required error={errors.name?.message} className="sm:col-span-2">
            {(p) => <Input {...p} {...form.register("name")} />}
          </Field>
          <Field label="Phone" error={errors.phone?.message}>
            {(p) => <Input {...p} type="tel" {...form.register("phone")} />}
          </Field>
          <Field label="Email" error={errors.email?.message}>
            {(p) => <Input {...p} type="email" {...form.register("email")} />}
          </Field>
          <Field label="GSTIN" error={errors.gstin?.message}>
            {(p) => <Input {...p} className="uppercase" {...form.register("gstin")} />}
          </Field>
          <Field label="PAN" error={errors.pan?.message}>
            {(p) => <Input {...p} className="uppercase" {...form.register("pan")} />}
          </Field>
          <Field label="Registered address" error={errors.address?.message} className="sm:col-span-2">
            {(p) => <Textarea {...p} rows={2} {...form.register("address")} />}
          </Field>
        </fieldset>
        {canEdit && (
          <div className="sm:col-span-2">
            <Button type="submit" className="phone:w-full" loading={isSubmitting} disabled={!isDirty}>
              Save details
            </Button>
          </div>
        )}
      </form>
    </Card>
  );
}

const ASSETS = [
  { kind: "logo", label: "Logo", hint: "Square image works best", urlKey: "logoUrl" },
  { kind: "signature", label: "Authorised signature", hint: "Transparent PNG on white", urlKey: "signatureUrl" },
  { kind: "stamp", label: "Company stamp", hint: "Printed on documents", urlKey: "stampUrl" },
] as const;

function Assets({ profile }: { profile: CompanyProfile }) {
  return (
    <Card className="p-5">
      <h2 className="text-sm font-semibold">Branding on documents</h2>
      <p className="mt-0.5 text-xs text-muted">PNG, JPG or WebP up to 5 MB</p>
      <div className="mt-4 grid gap-4 sm:grid-cols-3">
        {ASSETS.map((a) => (
          <AssetSlot key={a.kind} kind={a.kind} label={a.label} hint={a.hint} url={profile[a.urlKey]} />
        ))}
      </div>
    </Card>
  );
}

function AssetSlot({ kind, label, hint, url }: { kind: string; label: string; hint: string; url: string | null }) {
  const companyId = useCompanyId();
  const qc = useQueryClient();
  const { reloadMe } = useAuth();
  const canEdit = usePermission("settings", "edit");
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);

  async function run(fn: () => Promise<unknown>, done: string) {
    setBusy(true);
    try {
      await fn();
      await qc.invalidateQueries({ queryKey: ["company", companyId] });
      if (kind === "logo") await reloadMe();
      toast.success(done);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <p className="mb-1.5 text-[13px] font-medium">{label}</p>
      <div className="flex h-32 items-center justify-center rounded-lg border border-dashed border-line bg-surface/60">
        {url ? <img src={url} alt={label} className="max-h-28 max-w-[90%] object-contain" /> : <span className="text-xs text-muted">{hint}</span>}
      </div>
      {canEdit && (
        <div className="mt-2 flex gap-2">
          <Button variant="secondary" size="sm" loading={busy} onClick={() => input.current?.click()}>
            <ImagePlus className="h-3.5 w-3.5" /> {url ? "Replace" : "Upload"}
          </Button>
          {url && (
            <Button
              variant="ghost"
              size="sm"
              aria-label={`Remove ${label}`}
              onClick={() => run(() => api(`/companies/${companyId}/assets/${kind}`, { method: "DELETE" }), `${label} removed`)}
            >
              <Trash2 className="h-3.5 w-3.5" />
            </Button>
          )}
          <input
            ref={input}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            hidden
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (!file) return;
              if (file.size > 5 * 1024 * 1024) return toast.error("Image is larger than 5 MB");
              const body = new FormData();
              body.append("file", file);
              run(() => api(`/companies/${companyId}/assets/${kind}`, { method: "POST", body }), `${label} updated`);
            }}
          />
        </div>
      )}
    </div>
  );
}
