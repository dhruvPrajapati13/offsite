"use client";

import { useState, type CSSProperties } from "react";
import { toast } from "sonner";
import { round2, type ProjectBudgetView } from "@offsite/shared";
import { api } from "@/lib/api";
import { useCompanyId, usePermission } from "@/lib/company";
import { formatINR } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/form";
import { Card, ErrorState, Spinner } from "@/components/ui/misc";
import { toNum } from "@/features/materials/form-bits";
import { useBudget, useInvalidateBoq } from "./api";
import { Figure } from "./bits";

type Line = ProjectBudgetView["lines"][number];
const keyOf = (l: Line) => l.costCodeId ?? "";

/** The project's budget per cost code, next to the cost expected in its BOQs and the cost booked so far. */
export function BudgetPanel({ projectId }: { projectId: string }) {
  const companyId = useCompanyId();
  const canEdit = usePermission("boq", "edit");
  const budget = useBudget(projectId);
  const invalidate = useInvalidateBoq();
  const [draft, setDraft] = useState<Record<string, string> | null>(null);
  const [saving, setSaving] = useState(false);
  if (budget.isLoading) return <Spinner />;
  if (budget.error || !budget.data) return <ErrorState error={budget.error} onRetry={() => budget.refetch()} />;
  const b = budget.data;
  const showCost = b.actual !== null;

  // Codes under another code follow it.
  const ids = new Set(b.lines.map((l) => l.costCodeId));
  const top = b.lines.filter((l) => !l.groupId || !ids.has(l.groupId));
  const rows = top.flatMap((l) => [{ l, depth: 0 }, ...b.lines.filter((x) => x.groupId && x.groupId === l.costCodeId).map((x) => ({ l: x, depth: 1 }))]);
  const shown = draft ? rows : rows.filter(({ l }) => l.budget || l.boqCost || l.actual || b.lines.some((x) => x.groupId === l.costCodeId && l.costCodeId && (x.budget || x.boqCost || x.actual)));
  const total = draft ? round2(Object.values(draft).reduce((s, v) => s + toNum(v), 0)) : b.budget;

  async function save() {
    setSaving(true);
    try {
      await api(`/companies/${companyId}/projects/${projectId}/budget`, { method: "PUT", body: { lines: b.lines.map((l) => ({ costCodeId: l.costCodeId, amount: toNum(draft![keyOf(l)]) })) } });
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
        {showCost && <Figure label="Cost so far" value={formatINR(b.actual)} hint={b.budget ? `${((b.actual! / b.budget) * 100).toFixed(1)}% of the budget, before GST` : "Before GST"} tone={b.budget && b.actual! > b.budget ? "red" : undefined} />}
      </div>
      <Card>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-4 phone:px-4 phone:py-3">
          <h2 className="text-sm font-semibold">By cost code</h2>
          {canEdit && (draft ? (
            <div className="flex flex-wrap gap-2 phone:w-full phone:*:grow">
              <Button variant="secondary" size="sm" onClick={() => setDraft(Object.fromEntries(b.lines.map((l) => [keyOf(l), l.boqCost ? String(l.boqCost) : ""])))}>Fill from BOQ</Button>
              <Button variant="ghost" size="sm" onClick={() => setDraft(null)}>Cancel</Button>
              <Button size="sm" onClick={save} loading={saving}>Save budget</Button>
            </div>
          ) : (
            <Button variant="secondary" size="sm" onClick={() => setDraft(Object.fromEntries(b.lines.map((l) => [keyOf(l), l.budget ? String(l.budget) : ""])))}>{b.budget ? "Edit budget" : "Set budget"}</Button>
          ))}
        </div>
        {!shown.length ? (
          <p className="px-5 py-8 text-center text-sm text-muted">No budget yet. Set it by cost code to see where the project runs over.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="card-table w-full min-w-[620px] text-sm">
              <thead>
                <tr className="border-b border-line text-left text-xs text-muted">
                  <th className="px-5 py-2.5 font-medium">Cost code</th>
                  <th className="px-3 py-2.5 text-right font-medium">Budget</th>
                  <th className="px-3 py-2.5 text-right font-medium">BOQ cost</th>
                  {showCost && <th className="px-3 py-2.5 text-right font-medium">Cost so far</th>}
                  {showCost && <th className="px-5 py-2.5 text-right font-medium">Left</th>}
                </tr>
              </thead>
              <tbody>
                {shown.map(({ l, depth }) => (
                  <tr key={keyOf(l)} className="border-b border-line last:border-0" style={{ "--indent": depth ? "1rem" : "0px" } as CSSProperties}>
                    <td data-cell="title" className={`px-5 py-2.5 ${depth ? "pl-10" : ""}`}>{l.costCodeId ? `${l.code} · ${l.name}` : l.name}</td>
                    <td data-cell={draft ? undefined : "amount"} data-label={draft ? "Budget" : undefined} className="num px-3 py-1.5 text-right">
                      {draft ? <Input aria-label={`Budget for ${l.name}`} className="ml-auto h-9 w-32 text-right phone:h-10" inputMode="decimal" value={draft[keyOf(l)] ?? ""} onChange={(e) => setDraft((d) => ({ ...d!, [keyOf(l)]: e.target.value }))} /> : l.budget ? formatINR(l.budget) : "—"}
                    </td>
                    <td data-cell={l.boqCost ? "meta" : undefined} data-before="BOQ cost" className="num px-3 py-2.5 text-right">{l.boqCost ? formatINR(l.boqCost) : "—"}</td>
                    {showCost && <td data-cell={l.actual ? "meta" : undefined} data-before="Cost so far" className="num px-3 py-2.5 text-right">{l.actual ? formatINR(l.actual) : "—"}</td>}
                    {showCost && <td data-cell={l.budget || l.actual ? "status" : undefined} data-before="Left" className={`num px-5 py-2.5 text-right ${l.left! < 0 ? "font-medium text-red-700" : ""}`}>{l.budget || l.actual ? formatINR(l.left) : "—"}</td>}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
