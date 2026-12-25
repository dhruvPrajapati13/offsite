"use client";

import { useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { toast } from "sonner";
import {
  PROJECT_CATEGORIES,
  PROJECT_CATEGORY_LABELS,
  PROJECT_STAGES,
  PROJECT_STAGE_LABELS,
  PROJECT_STATUSES,
  PROJECT_STATUS_LABELS,
  projectSchema,
  type ProjectInput,
} from "@offsite/shared";
import { api } from "@/lib/api";
import { useCompanyId } from "@/lib/company";
import { handleFormError } from "@/lib/forms";
import { Button } from "@/components/ui/button";
import { Field, Input, Select, Textarea } from "@/components/ui/form";
import { Drawer } from "@/components/ui/overlay";
import { useMasters } from "@/features/settings/api";
import { ProjectIllustration } from "./project-illustration";
import { useInvalidateProjects, type ProjectDetail } from "./api";

const empty: ProjectInput = {
  name: "",
  code: "",
  clientName: "",
  address: "",
  city: "",
  latitude: "",
  longitude: "",
  siteRadiusM: "200",
  startDate: "",
  endDate: "",
  stage: "planning",
  category: "residential",
  status: "ongoing",
  estimatedBudget: "",
  branchId: "",
};

function fromProject(p: ProjectDetail): ProjectInput {
  const s = (v: number | string | null | undefined) => (v === null || v === undefined ? "" : String(v));
  return {
    name: p.name,
    code: p.code ?? "",
    clientName: p.clientName ?? "",
    address: p.address ?? "",
    city: p.city ?? "",
    latitude: s(p.latitude),
    longitude: s(p.longitude),
    siteRadiusM: s(p.siteRadiusM),
    startDate: p.startDate ?? "",
    endDate: p.endDate ?? "",
    stage: p.stage as ProjectInput["stage"],
    category: p.category as ProjectInput["category"],
    status: p.status,
    estimatedBudget: s(p.estimatedBudget),
    branchId: p.branch?.id ?? "",
  };
}

interface Props {
  open: boolean;
  onClose: () => void;
  project?: ProjectDetail;
  onSaved?: (p: ProjectDetail) => void;
}

/** Create or edit a project in a side drawer. The form mounts fresh each time it opens. */
export function ProjectFormDrawer(props: Props) {
  return props.open ? <ProjectForm {...props} /> : null;
}

function ProjectForm({ open, onClose, project, onSaved }: Props) {
  const companyId = useCompanyId();
  const invalidate = useInvalidateProjects();
  const branches = useMasters("branches");
  const form = useForm({ resolver: zodResolver(projectSchema), defaultValues: project ? fromProject(project) : empty });
  const category = useWatch({ control: form.control, name: "category" }) ?? "residential";
  const { errors, isSubmitting } = form.formState;
  const editing = !!project;

  const onSubmit = form.handleSubmit(async (values) => {
    try {
      const saved = await api<ProjectDetail>(
        editing ? `/companies/${companyId}/projects/${project!.id}` : `/companies/${companyId}/projects`,
        { method: editing ? "PATCH" : "POST", version: project?.version, body: values },
      );
      await invalidate();
      toast.success(editing ? "Project updated" : "Project created");
      onSaved?.(saved);
      onClose();
    } catch (err) {
      handleFormError(err, form.setError);
    }
  });

  const r = form.register;
  return (
    <Drawer
      open={open}
      onClose={onClose}
      title={editing ? "Edit project" : "New project"}
      description={editing ? project!.name : "Start with a name. You can fill in the rest later."}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={onSubmit} loading={isSubmitting}>
            {editing ? "Save changes" : "Create project"}
          </Button>
        </>
      }
    >
      <form onSubmit={onSubmit} className="space-y-6 max-[420px]:[&_section>*]:col-span-2" noValidate>
        <section className="grid grid-cols-2 gap-4">
          <div className="col-span-2 flex items-center gap-3 rounded-xl bg-brand-50 px-3 py-1">
            <ProjectIllustration category={category} className="size-16 mix-blend-multiply brightness-110" />
            <div>
              <h3 className="text-sm font-semibold">Project details</h3>
              <p className="text-xs text-muted">{PROJECT_CATEGORY_LABELS[category]}</p>
            </div>
          </div>
          <Field label="Project name" required error={errors.name?.message} className="col-span-2">
            {(p) => <Input {...p} placeholder="e.g. Green Valley Residency" {...r("name")} />}
          </Field>
          <Field label="Project code" error={errors.code?.message}>
            {(p) => <Input {...p} placeholder="GVR-01" {...r("code")} />}
          </Field>
          <Field label="Client" error={errors.clientName?.message}>
            {(p) => <Input {...p} {...r("clientName")} />}
          </Field>
          <Field label="Category" error={errors.category?.message}>
            {(p) => (
              <Select {...p} {...r("category")}>
                {PROJECT_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {PROJECT_CATEGORY_LABELS[c]}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label="Stage" error={errors.stage?.message}>
            {(p) => (
              <Select {...p} {...r("stage")}>
                {PROJECT_STAGES.map((s) => (
                  <option key={s} value={s}>
                    {PROJECT_STAGE_LABELS[s]}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          {editing && (
            <Field label="Status" error={errors.status?.message}>
              {(p) => (
                <Select {...p} {...r("status")}>
                  {PROJECT_STATUSES.map((s) => (
                    <option key={s} value={s}>
                      {PROJECT_STATUS_LABELS[s]}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
          )}
          <Field label="Branch" error={errors.branchId?.message}>
            {(p) => (
              <Select {...p} {...r("branchId")}>
                <option value="">No branch</option>
                {branches.data?.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        </section>

        <section className="grid grid-cols-2 gap-4 border-t border-line pt-5">
          <h3 className="col-span-2 text-sm font-semibold">Schedule and budget</h3>
          <Field label="Start date" error={errors.startDate?.message}>
            {(p) => <Input {...p} type="date" {...r("startDate")} />}
          </Field>
          <Field label="End date" error={errors.endDate?.message}>
            {(p) => <Input {...p} type="date" {...r("endDate")} />}
          </Field>
          <Field label="Estimated budget (₹)" error={errors.estimatedBudget?.message} className="col-span-2">
            {(p) => <Input {...p} inputMode="decimal" placeholder="0" {...r("estimatedBudget")} />}
          </Field>
        </section>

        <section className="grid grid-cols-2 gap-4 border-t border-line pt-5">
          <h3 className="col-span-2 text-sm font-semibold">Site location</h3>
          <Field label="Site address" error={errors.address?.message} className="col-span-2">
            {(p) => <Textarea {...p} rows={2} {...r("address")} />}
          </Field>
          <Field label="City" error={errors.city?.message}>
            {(p) => <Input {...p} {...r("city")} />}
          </Field>
          <Field
            label="Site boundary radius (m)"
            error={errors.siteRadiusM?.message}
            hint="Used to check attendance punch-ins"
          >
            {(p) => <Input {...p} inputMode="numeric" {...r("siteRadiusM")} />}
          </Field>
          <Field label="Latitude" error={errors.latitude?.message}>
            {(p) => <Input {...p} inputMode="decimal" placeholder="22.7196" {...r("latitude")} />}
          </Field>
          <Field label="Longitude" error={errors.longitude?.message}>
            {(p) => <Input {...p} inputMode="decimal" placeholder="75.8577" {...r("longitude")} />}
          </Field>
          <div className="col-span-2">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                if (!navigator.geolocation) return toast.error("Location isn't available in this browser");
                navigator.geolocation.getCurrentPosition(
                  (pos) => {
                    form.setValue("latitude", pos.coords.latitude.toFixed(6));
                    form.setValue("longitude", pos.coords.longitude.toFixed(6));
                  },
                  () => toast.error("Couldn't get your location"),
                );
              }}
            >
              Use my current location
            </Button>
          </div>
        </section>
        <button type="submit" hidden />
      </form>
    </Drawer>
  );
}
