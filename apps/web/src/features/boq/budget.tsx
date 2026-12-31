"use client";

import { useState } from "react";
import { toast } from "sonner";
import { round2 } from "@offsite/shared";
import { api } from "@/lib/api";
import { useCompanyId, usePermission } from "@/lib/company";
import { formatINR } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/form";
import { Card, ErrorState, Spinner } from "@/components/ui/misc";
import { toNum } from "@/features/materials/form-bits";
import { useBudget, useInvalidateBoq } from "./api";
import { Figure } from "./bits";

export function BudgetPanel({ projectId }: { projectId: string }) {
  const companyId = useCompanyId();
  const canEdit = usePermission("boq", "edit");
  const budget = useBudget(projectId);
  const invalidate = useInvalidateBoq();
  const [draft, setDraft] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  if (budget.isLoading) return <Spinner />;
  if (budget.error || !budget.data) return <ErrorState error={budget.error} onRetry={() => budget.refetch()} />;
  const b = budget.data;
  const showCost = b.actual !== null;

  const total = draft === null ? b.budget : round2(toNum(draft));

  async function save() {
    setSaving(true);
    try {
      await api(`/companies/${companyId}/projects/${projectId}/budget`, { method: "PUT", body: { amount: total } });
      await invalidate();
      toast.success("Budget saved");
      setDraft(null);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="grid gap-3 phone:grid-cols-2 phone:gap-2 md:grid-cols-3">
        <Figure label="Budget" value={formatINR(total)} hint="Shown as the project’s estimated budget" />
        <Figure label="Cost in the BOQ" value={formatINR(b.boqCost)} hint="Quantity × unit cost of every item" />
        {showCost && <Figure label="Cost so far" value={formatINR(b.actual)} hint={total ? `${((b.actual! / total) * 100).toFixed(1)}% of the budget, before GST` : "Before GST"} tone={total && b.actual! > total ? "red" : undefined} />}
      </div>
      <Card className="space-y-3 p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-sm font-semibold">Project budget</h2>
          {canEdit && (draft !== null ? (
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" size="sm" onClick={() => setDraft(String(b.boqCost))}>Fill from BOQ</Button>
              <Button variant="ghost" size="sm" onClick={() => setDraft(null)}>Cancel</Button>
              <Button size="sm" onClick={save} disabled={!draft.trim() || !Number.isFinite(Number(draft)) || Number(draft) < 0} loading={saving}>Save budget</Button>
            </div>
          ) : (
            <Button variant="secondary" size="sm" onClick={() => setDraft(b.budget ? String(b.budget) : "")}>{b.budget ? "Edit budget" : "Set budget"}</Button>
          ))}
        </div>
        {draft !== null && <label className="block text-sm">Budget (₹)<Input autoFocus className="mt-1" inputMode="decimal" value={draft} onChange={(e) => setDraft(e.target.value)} /></label>}
        {showCost && <p className="text-sm text-muted">Budget left <strong className="num text-text">{formatINR(total - b.actual!)}</strong></p>}
      </Card>
    </div>
  );
}
