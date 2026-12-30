"use client";

import { useParams } from "next/navigation";
import { useState } from "react";
import { useFieldArray, useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { toast } from "sonner";
import { Plus, Trash2 } from "lucide-react";
import {
  computeSalary,
  DEDUCTION_TYPES,
  DEDUCTION_TYPE_LABELS,
  DEFAULT_TEMPLATE_COMPONENTS,
  EARNING_TYPES,
  EARNING_TYPE_LABELS,
  salaryTemplateSchema,
  type SalaryTemplateInput,
  type TemplateComponents,
} from "@offsite/shared";
import { api } from "@/lib/api";
import { usePermission } from "@/lib/company";
import { formatINR } from "@/lib/format";
import { handleFormError } from "@/lib/forms";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Checkbox, Field, Input, Select } from "@/components/ui/form";
import { ConfirmDialog, Drawer } from "@/components/ui/overlay";
import { Badge, Card, ErrorState, RowMenu, Spinner } from "@/components/ui/misc";
import { useInvalidatePayroll, useTemplates, type SalaryTemplate } from "@/features/payroll/api";

export default function SalaryTemplatesPage() {
  const { companyId } = useParams<{ companyId: string }>();
  const templates = useTemplates();
  const invalidate = useInvalidatePayroll();
  const canEdit = usePermission("payroll", "edit");
  const [editing, setEditing] = useState<SalaryTemplate | "new" | null>(null);
  const [removing, setRemoving] = useState<SalaryTemplate | null>(null);

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-2xl text-sm text-muted">
          A template splits a salary into earnings (the first is the basic) and works out deductions such as PF and ESI. TDS is entered per person in each run.
        </p>
        {canEdit && (
          <Button className="phone:w-full" onClick={() => setEditing("new")}>
            <Plus className="h-4 w-4" /> New template
          </Button>
        )}
      </div>
      {templates.isLoading ? (
        <Spinner label="Loading templates" />
      ) : templates.error ? (
        <ErrorState error={templates.error} onRetry={() => templates.refetch()} />
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {templates.data?.map((t) => (
            <Card key={t.id} className="p-5">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h3 className="flex items-center gap-2 font-semibold">
                    {t.name} {t.isDefault && <Badge tone="brand">Default</Badge>}
                  </h3>
                  <p className="text-xs text-muted">{t.memberCount ? `${t.memberCount} people` : "Used by people without a template"}</p>
                </div>
                {canEdit && (
                  <RowMenu
                    items={[
                      { label: "Edit", onClick: () => setEditing(t) },
                      { label: "Delete", danger: true, onClick: () => setRemoving(t), hidden: t.isDefault },
                    ]}
                  />
                )}
              </div>
              <TemplateSummary components={t.components} />
            </Card>
          ))}
        </div>
      )}
      {editing && <TemplateDrawer key={editing === "new" ? "new" : editing.id} template={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
      <ConfirmDialog
        open={!!removing}
        onClose={() => setRemoving(null)}
        danger
        title="Delete template?"
        confirmLabel="Delete"
        message={`People on “${removing?.name}” will use the default template.`}
        onConfirm={async () => {
          try {
            await api(`/companies/${companyId}/payroll/templates/${removing!.id}`, { method: "DELETE" });
            await invalidate();
            toast.success("Template deleted");
            setRemoving(null);
          } catch (e) {
            toast.error((e as Error).message);
          }
        }}
      />
    </div>
  );
}

function describe(type: string, value: number, labels: Record<string, string>) {
  if (type === "remainder") return "Rest of gross";
  if (type === "fixed") return `${formatINR(value)} fixed`;
  return `${value}${labels[type].replace(/^%/, "%")}`;
}

function TemplateSummary({ components: c }: { components: TemplateComponents }) {
  return (
    <div className="mt-4 grid gap-4 text-sm sm:grid-cols-2">
      <div>
        <p className="mb-1 text-xs font-medium text-muted">Earnings</p>
        <ul className="space-y-1">
          {c.earnings.map((e, i) => (
            <li key={e.name} className="flex justify-between gap-2">
              <span>
                {e.name}
                {i === 0 && <span className="text-xs text-muted"> (basic)</span>}
              </span>
              <span className="text-muted">{describe(e.type, e.value, EARNING_TYPE_LABELS)}</span>
            </li>
          ))}
        </ul>
      </div>
      <div>
        <p className="mb-1 text-xs font-medium text-muted">Deductions</p>
        <ul className="space-y-1">
          {c.deductions.map((d) => (
            <li key={d.name} className="flex justify-between gap-2">
              <span>{d.name}</span>
              <span className="text-right text-muted">
                {describe(d.type, d.value, DEDUCTION_TYPE_LABELS)}
                {d.baseCap ? `, base up to ${formatINR(d.baseCap)}` : ""}
                {d.maxGross ? `, if gross ≤ ${formatINR(d.maxGross)}` : ""}
              </span>
            </li>
          ))}
          {!c.deductions.length && <li className="text-muted">None</li>}
        </ul>
      </div>
    </div>
  );
}

/** One earning or deduction on a phone: the name with its remove button, then its boxes two to a line. */
const PHONE_ROW = "phone:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_2.5rem] phone:rounded-lg phone:border phone:border-line phone:p-2.5";
const PHONE_REMOVE = "phone:col-start-3 phone:row-start-1";
/** A box whose column heading isn't shown on phones says it above itself. */
const PHONE_LABEL = "phone:before:mb-1 phone:before:block phone:before:text-[11px] phone:before:text-muted phone:before:content-[attr(data-top)]";

function TemplateDrawer({ template, onClose }: { template: SalaryTemplate | null; onClose: () => void }) {
  const { companyId } = useParams<{ companyId: string }>();
  const invalidate = useInvalidatePayroll();
  const [sample, setSample] = useState("30000");
  const form = useForm({
    resolver: zodResolver(salaryTemplateSchema),
    defaultValues: {
      name: template?.name ?? "",
      isDefault: template?.isDefault ?? false,
      components: template?.components ?? DEFAULT_TEMPLATE_COMPONENTS,
    } as SalaryTemplateInput,
  });
  const earnings = useFieldArray({ control: form.control, name: "components.earnings" });
  const deductions = useFieldArray({ control: form.control, name: "components.deductions" });
  const { errors, isSubmitting } = form.formState;
  const r = form.register;

  // Live preview: parse what's typed so far; show nothing while it's incomplete.
  const watched = useWatch({ control: form.control, name: "components" });
  const parsed = salaryTemplateSchema.shape.components.safeParse(watched);
  const gross = Number(sample) || 0;
  const preview = parsed.success ? computeSalary(parsed.data, { monthlyGross: gross, earnedGross: gross }) : null;

  const onSubmit = form.handleSubmit(async (values) => {
    try {
      await api(template ? `/companies/${companyId}/payroll/templates/${template.id}` : `/companies/${companyId}/payroll/templates`, {
        method: template ? "PATCH" : "POST",
        body: values,
      });
      await invalidate();
      toast.success(template ? "Template saved" : "Template added");
      onClose();
    } catch (err) {
      handleFormError(err, form.setError);
    }
  });

  const earningsError = (errors.components?.earnings as { message?: string; root?: { message?: string } } | undefined);

  return (
    <Drawer
      open
      onClose={onClose}
      title={template ? `Edit ${template.name}` : "New salary template"}
      width="max-w-3xl"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={onSubmit} loading={isSubmitting}>
            Save template
          </Button>
        </>
      }
    >
      <form onSubmit={onSubmit} className="space-y-6" noValidate>
        <div className="flex flex-wrap items-end gap-4">
          <Field label="Template name" required error={errors.name?.message} className="min-w-64 flex-1 phone:min-w-0 phone:basis-full">
            {(p) => <Input {...p} placeholder="e.g. Site staff" {...r("name")} />}
          </Field>
          <div className="pb-2">
            {template?.isDefault ? (
              <Badge tone="brand">Company default</Badge>
            ) : (
              <Checkbox label="Make this the company default" {...r("isDefault")} />
            )}
          </div>
        </div>

        <section>
          <div className="mb-2 flex items-center justify-between">
            <h3 className="text-sm font-semibold">Earnings</h3>
            <Button size="sm" variant="secondary" onClick={() => earnings.append({ name: "", type: "pct_gross", value: 0 })}>
              <Plus className="h-3.5 w-3.5" /> Add earning
            </Button>
          </div>
          <p className="mb-2 text-xs text-muted">The first earning is the basic. One earning can take the rest of the gross.</p>
          <div className="space-y-2">
            {earnings.fields.map((f, i) => (
              <div key={f.id} className={cn("grid grid-cols-[1fr_150px_100px_32px] items-start gap-2", PHONE_ROW)}>
                <Input aria-label={`Earning ${i + 1} name`} placeholder="Name" className="phone:col-span-2" {...r(`components.earnings.${i}.name`)} />
                <Select aria-label={`Earning ${i + 1} type`} {...r(`components.earnings.${i}.type`)}>
                  {EARNING_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {EARNING_TYPE_LABELS[t]}
                    </option>
                  ))}
                </Select>
                <Input
                  aria-label={`Earning ${i + 1} value`}
                  inputMode="decimal"
                  readOnly={watched?.earnings?.[i]?.type === "remainder"}
                  className={cn("phone:col-span-2", watched?.earnings?.[i]?.type === "remainder" && "bg-surface text-muted")}
                  {...r(`components.earnings.${i}.value`)}
                />
                <Button variant="ghost" size="icon" className={PHONE_REMOVE} onClick={() => earnings.remove(i)} aria-label={`Remove earning ${i + 1}`} disabled={earnings.fields.length === 1}>
                  <Trash2 className="h-4 w-4" />
                </Button>
              </div>
            ))}
          </div>
          {(earningsError?.message || earningsError?.root?.message) && (
            <p className="mt-1 text-xs text-red-600">{earningsError.message ?? earningsError.root?.message}</p>
          )}
        </section>

        <section>
          <div className="mb-2 flex items-center justify-between">
            <h3 className="text-sm font-semibold">Deductions</h3>
            <Button size="sm" variant="secondary" onClick={() => deductions.append({ name: "", type: "pct_basic", value: 0, baseCap: null, maxGross: null })}>
              <Plus className="h-3.5 w-3.5" /> Add deduction
            </Button>
          </div>
          <div className="space-y-2">
            {deductions.fields.length > 0 && (
              <div className="grid grid-cols-[1fr_130px_80px_110px_110px_32px] gap-2 text-[11px] text-muted phone:hidden">
                <span>Name</span>
                <span>Type</span>
                <span>Value</span>
                <span>Base up to ₹</span>
                <span>Only if gross ≤ ₹</span>
                <span />
              </div>
            )}
            {deductions.fields.map((f, i) => (
              <div key={f.id} className={cn("grid grid-cols-[1fr_130px_80px_110px_110px_32px] items-start gap-2", PHONE_ROW)}>
                <Input aria-label={`Deduction ${i + 1} name`} placeholder="Name" className="phone:col-span-2" {...r(`components.deductions.${i}.name`)} />
                <Select aria-label={`Deduction ${i + 1} type`} {...r(`components.deductions.${i}.type`)}>
                  {DEDUCTION_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {DEDUCTION_TYPE_LABELS[t]}
                    </option>
                  ))}
                </Select>
                <Input aria-label={`Deduction ${i + 1} value`} inputMode="decimal" className="phone:col-span-2" {...r(`components.deductions.${i}.value`)} />
                <div className={PHONE_LABEL} data-top="Base up to ₹">
                  <Input aria-label={`Deduction ${i + 1} base cap`} inputMode="decimal" placeholder="No cap" {...r(`components.deductions.${i}.baseCap`)} />
                </div>
                <div className={cn(PHONE_LABEL, "phone:col-span-2")} data-top="Only if gross ≤ ₹">
                  <Input aria-label={`Deduction ${i + 1} gross limit`} inputMode="decimal" placeholder="Always" {...r(`components.deductions.${i}.maxGross`)} />
                </div>
                <Button variant="ghost" size="icon" className={PHONE_REMOVE} onClick={() => deductions.remove(i)} aria-label={`Remove deduction ${i + 1}`}>
                  <Trash2 className="h-4 w-4" />
                </Button>
              </div>
            ))}
          </div>
        </section>

        <section className="rounded-lg bg-surface p-4">
          <div className="mb-3 flex items-center gap-3">
            <h3 className="text-sm font-semibold">Preview</h3>
            <Input aria-label="Sample monthly gross" inputMode="decimal" className="w-36" value={sample} onChange={(e) => setSample(e.target.value)} />
            <span className="text-xs text-muted">monthly gross</span>
          </div>
          {preview ? (
            <div className="grid gap-4 text-sm sm:grid-cols-2">
              <ul className="space-y-1">
                {preview.earnings.map((e) => (
                  <li key={e.name} className="flex justify-between">
                    <span>{e.name}</span>
                    <span className="num">{formatINR(e.amount, true)}</span>
                  </li>
                ))}
              </ul>
              <ul className="space-y-1">
                {preview.deductions.map((d) => (
                  <li key={d.name} className="flex justify-between">
                    <span>{d.name}</span>
                    <span className="num">{formatINR(d.amount, true)}</span>
                  </li>
                ))}
                <li className="flex justify-between border-t border-line pt-1 font-medium">
                  <span>Take-home (before TDS)</span>
                  <span className="num">{formatINR(preview.gross - preview.totalDeductions, true)}</span>
                </li>
              </ul>
            </div>
          ) : (
            <p className="text-xs text-muted">Finish the rows above to see a preview.</p>
          )}
        </section>
        <button type="submit" hidden />
      </form>
    </Drawer>
  );
}
