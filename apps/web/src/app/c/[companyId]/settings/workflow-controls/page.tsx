"use client";

import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { LIMIT_MODE_LABELS, LIMIT_MODES, type LimitMode, type WorkflowControls } from "@offsite/shared";
import { api } from "@/lib/api";
import { useCompanyId } from "@/lib/company";
import { RequireAdmin } from "@/components/common/guard";
import { Button } from "@/components/ui/button";
import { Checkbox, Field, Input, Select } from "@/components/ui/form";
import { Card, ErrorState, Spinner } from "@/components/ui/misc";
import { useApiErrors } from "@/features/materials/form-bits";
import { useWorkflowControls } from "@/features/settings/api";

type LimitKey = "overEstimateRequests" | "billsAboveOrder" | "billsAboveWork" | "progressAbovePlan";
const LIMITS: { key: LimitKey; label: string; hint: string; modes: readonly LimitMode[] }[] = [
  { key: "billsAboveOrder", label: "Bills above the purchase order", hint: "More than was ordered or received, or at a higher rate.", modes: LIMIT_MODES },
  { key: "billsAboveWork", label: "Bills above the work done", hint: "Client bills above the BOQ work done, and subcontractor bills above what was measured.", modes: LIMIT_MODES },
  { key: "overEstimateRequests", label: "Material requests above the estimate", hint: "When a project’s requests go past the estimated quantity.", modes: LIMIT_MODES },
  { key: "progressAbovePlan", label: "Task progress above the plan", hint: "Quantity done beyond the task’s planned quantity.", modes: ["allow", "block"] },
];
const REQUIRED: { key: "costCodeRequired" | "receiptChallanRequired" | "receiptVehicleRequired"; label: string; hint: string }[] = [
  { key: "costCodeRequired", label: "Cost code on bills and expenses", hint: "Needed for the budget to compare planned and actual cost." },
  { key: "receiptChallanRequired", label: "Delivery challan number when receiving material", hint: "Asked for on every goods receipt." },
  { key: "receiptVehicleRequired", label: "Vehicle number when receiving material", hint: "Asked for on every goods receipt." },
];

/** Settings › Workflow controls: how strict the company is about entries past a limit. */
export default function ControlsPage() {
  const controls = useWorkflowControls();
  return (
    <RequireAdmin>
      {controls.isLoading ? <Spinner /> : controls.error || !controls.data ? <ErrorState error={controls.error} onRetry={() => controls.refetch()} /> : <ControlsForm saved={controls.data} />}
    </RequireAdmin>
  );
}

function ControlsForm({ saved }: { saved: WorkflowControls }) {
  const companyId = useCompanyId();
  const qc = useQueryClient();
  const err = useApiErrors();
  const [v, setV] = useState({ ...saved, backdateDays: saved.backdateDays === null ? "" : String(saved.backdateDays) });
  const [saving, setSaving] = useState(false);

  async function save() {
    setSaving(true);
    try {
      await api(`/companies/${companyId}/workflow-controls`, { method: "PUT", body: v });
      await qc.invalidateQueries({ queryKey: ["workflow-controls", companyId] });
      toast.success("Workflow controls saved");
      err.clear();
    } catch (e) {
      err.fail(e);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-5">
      <Card className="p-5 phone:p-4">
        <h2 className="text-sm font-semibold">Limits</h2>
        <p className="mt-1 text-sm text-muted">“Needs approval” saves the entry and sends it through your approval rules, or to an Admin if no rule fits.</p>
        <div className="mt-4 divide-y divide-line">
          {LIMITS.map((l) => (
            <div key={l.key} className="flex flex-wrap items-center justify-between gap-3 py-3.5">
              <label htmlFor={l.key} className="min-w-52 flex-1 text-sm font-medium">{l.label}<span className="block text-xs font-normal text-muted">{l.hint}</span></label>
              <Select id={l.key} className="w-44 phone:w-full" value={v[l.key]} onChange={(e) => setV({ ...v, [l.key]: e.target.value })}>{l.modes.map((m) => <option key={m} value={m}>{LIMIT_MODE_LABELS[m]}</option>)}</Select>
            </div>
          ))}
        </div>
      </Card>
      <Card className="p-5 phone:p-4">
        <h2 className="text-sm font-semibold">Always ask for</h2>
        <div className="mt-4 space-y-4">{REQUIRED.map((r) => <Checkbox key={r.key} label={r.label} description={r.hint} checked={v[r.key]} onChange={(e) => setV({ ...v, [r.key]: e.target.checked })} />)}</div>
      </Card>
      <Card className="p-5 phone:p-4">
        <h2 className="text-sm font-semibold">Old entries</h2>
        <Field label="Lock entries older than (days)" className="mt-4 max-w-xs" error={err.get("backdateDays")} hint="Only Admins can add, change or delete older ones. Leave empty for no limit.">
          {(p) => <Input {...p} inputMode="numeric" value={v.backdateDays} onChange={(e) => setV({ ...v, backdateDays: e.target.value })} placeholder="No limit" />}
        </Field>
      </Card>
      <Button className="phone:w-full" onClick={save} loading={saving}>Save controls</Button>
    </div>
  );
}
