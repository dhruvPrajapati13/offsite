"use client";

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ArrowDown, ArrowUp, Pencil, Plus, Trash2, X } from "lucide-react";
import {
  AMOUNT_DOC_TYPES,
  APPROVAL_DOC_LABELS,
  APPROVAL_DOC_TYPES,
  approvalRuleSchema,
  type ApprovalDocType,
} from "@offsite/shared";
import { api, ApiError } from "@/lib/api";
import { useCompanyId, usePermission } from "@/lib/company";
import { formatINR } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Checkbox, Field, Input, Select } from "@/components/ui/form";
import { ConfirmDialog, Drawer } from "@/components/ui/overlay";
import { Badge, Card, EmptyState, ErrorState, RowMenu, Spinner } from "@/components/ui/misc";
import { useMembers, useRoles } from "@/features/settings/api";

interface Rule {
  version: number;
  id: string;
  docType: ApprovalDocType;
  name: string;
  minAmount: number | null;
  maxAmount: number | null;
  active: boolean;
  allowSkip: boolean;
  levels: { level: number; roleId: string | null; memberId: string | null; label: string }[];
}

const DOC_HINTS: Record<ApprovalDocType, string> = {
  transaction: "These levels apply to project entries. Office entries go to Admins, and to roles with Approve ticked for Finance (whole company).",
  payment_request: "Payment requests go to Admins, and to roles with Approve ticked for Finance (whole company).",
  leave_request: "Leave applied for by staff.",
  payroll_run: "A month's payroll before it can be paid.",
  material_request: "Materials requested by site teams. Without a rule, anyone with Project approve permission decides.",
  purchase_order: "Orders to material suppliers. Nothing can be received against an order until it is approved.",
  work_order: "Orders to subcontractors. Work can’t be measured or billed until the order is approved.",
};

function range(r: Pick<Rule, "minAmount" | "maxAmount">) {
  const min = r.minAmount ?? 0;
  if (r.maxAmount === null) return min > 0 ? `${formatINR(min)} and above` : "Any amount";
  return `${formatINR(min)} – ${formatINR(r.maxAmount)}`;
}

/** Settings › Multi-level approval: which documents need approval, for which amounts, by whom, in what order. */
export default function ApprovalRulesPage() {
  const companyId = useCompanyId();
  const qc = useQueryClient();
  const canEdit = usePermission("settings", "edit");
  const rules = useQuery({ queryKey: ["approval-rules", companyId], queryFn: () => api<Rule[]>(`/companies/${companyId}/approval-rules`) });
  const [editing, setEditing] = useState<{ rule?: Rule; docType: ApprovalDocType } | null>(null);
  const [deleting, setDeleting] = useState<Rule | null>(null);
  const refresh = () => qc.invalidateQueries({ queryKey: ["approval-rules", companyId] });

  if (rules.isLoading) return <Spinner label="Loading rules" />;
  if (rules.error) return <ErrorState error={rules.error} onRetry={() => rules.refetch()} />;

  return (
    <div className="space-y-5">
      <Card className="p-5">
        <h2 className="text-sm font-semibold">How approval works</h2>
        <p className="mt-1 text-sm text-muted">
          When something is saved, Offsite looks for an active rule for its type whose amount range fits. If one is found, it waits for each level in
          turn before it counts in balances or can be paid; if none fits, it’s approved straight away. Admins can approve at any level, and their approval
          completes the request.
        </p>
      </Card>

      {APPROVAL_DOC_TYPES.map((docType) => {
        const list = rules.data?.filter((r) => r.docType === docType) ?? [];
        return (
          <Card key={docType}>
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line px-5 py-4 phone:px-4">
              <div>
                <h3 className="text-sm font-semibold">{APPROVAL_DOC_LABELS[docType]}</h3>
                <p className="mt-0.5 text-xs text-muted">{DOC_HINTS[docType]}</p>
              </div>
              {canEdit && (
                <Button size="sm" variant="secondary" onClick={() => setEditing({ docType })}>
                  <Plus className="h-3.5 w-3.5" /> Add rule
                </Button>
              )}
            </div>
            {!list.length ? (
              <p className="px-5 py-4 text-sm text-muted">No rule: approved automatically.</p>
            ) : (
              <ul>
                {list.map((r) => (
                  <li key={r.id} className="flex flex-wrap items-center gap-x-5 gap-y-2 border-b border-line px-5 py-3 last:border-0 phone:grid phone:grid-cols-[minmax(0,1fr)_auto] phone:px-4">
                    <div className="min-w-48 flex-1 phone:min-w-0">
                      <p className="flex items-center gap-2 phone:flex-wrap text-sm font-medium">
                        {r.name}
                        {!r.active && <Badge tone="neutral">Off</Badge>}
                        {r.docType !== "payment_request" && r.allowSkip && <Badge tone="blue">Higher levels may skip</Badge>}
                      </p>
                      {AMOUNT_DOC_TYPES.includes(r.docType) && <p className="text-xs text-muted">{range(r)}</p>}
                    </div>
                    <ol className="flex flex-wrap items-center gap-1.5 text-xs phone:order-1 phone:col-span-2">
                      {r.docType === "payment_request" ? <li>Admin</li> : r.levels.map((l, i) => (
                        <li key={l.level} className="flex items-center gap-1.5">
                          {i > 0 && <span className="text-muted">→</span>}
                          <span className="rounded-md bg-surface px-2 py-1">
                            <span className="text-muted">L{l.level}</span> {l.label}
                          </span>
                        </li>
                      ))}
                    </ol>
                    {canEdit && (
                      <RowMenu
                        items={[
                          { label: "Edit", icon: <Pencil className="h-3.5 w-3.5" />, onClick: () => setEditing({ rule: r, docType: r.docType }) },
                          { label: "Delete", icon: <Trash2 className="h-3.5 w-3.5" />, danger: true, onClick: () => setDeleting(r) },
                        ]}
                      />
                    )}
                  </li>
                ))}
              </ul>
            )}
          </Card>
        );
      })}

      {!rules.data?.length && !canEdit && <EmptyState title="No approval rules yet" />}

      {editing && <RuleDrawer key={editing.rule?.id ?? editing.docType} rule={editing.rule} docType={editing.docType} onClose={() => setEditing(null)} onSaved={refresh} />}
      <ConfirmDialog
        open={!!deleting}
        onClose={() => setDeleting(null)}
        danger
        title="Delete rule?"
        confirmLabel="Delete"
        message={<>New entries won’t need <strong className="text-text">{deleting?.name}</strong> any more. Requests already in progress keep their steps.</>}
        onConfirm={async () => {
          try {
            await api(`/companies/${companyId}/approval-rules/${deleting!.id}`, { method: "DELETE" });
            toast.success("Rule deleted");
            setDeleting(null);
            refresh();
          } catch (e) {
            toast.error((e as Error).message);
          }
        }}
      />
    </div>
  );
}

type LevelDraft = { key: string; value: string }; // "role:<id>" | "member:<id>" | ""

function RuleDrawer({ rule, docType, onClose, onSaved }: { rule?: Rule; docType: ApprovalDocType; onClose: () => void; onSaved: () => void }) {
  const companyId = useCompanyId();
  const roles = useRoles();
  const members = useMembers();
  const [name, setName] = useState(rule?.name ?? `${APPROVAL_DOC_LABELS[docType]}`);
  const [minAmount, setMin] = useState(rule?.minAmount ? String(rule.minAmount) : "");
  const [maxAmount, setMax] = useState(rule?.maxAmount !== null && rule?.maxAmount !== undefined ? String(rule.maxAmount) : "");
  const [active, setActive] = useState(rule?.active ?? true);
  const [allowSkip, setAllowSkip] = useState(rule?.allowSkip ?? false);
  const [levels, setLevels] = useState<LevelDraft[]>(
    rule?.levels.map((l) => ({ key: crypto.randomUUID(), value: l.roleId ? `role:${l.roleId}` : `member:${l.memberId}` })) ?? [{ key: crypto.randomUUID(), value: "" }],
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const adminOnly = docType === "payment_request";
  const adminRole = roles.data?.find((r) => r.isAdmin);
  const usesAmount = AMOUNT_DOC_TYPES.includes(docType);

  const move = (i: number, by: number) =>
    setLevels((ls) => {
      const next = [...ls];
      [next[i], next[i + by]] = [next[i + by], next[i]];
      return next;
    });

  async function save() {
    const body = {
      docType,
      name,
      minAmount: usesAmount ? minAmount : null,
      maxAmount: usesAmount ? maxAmount : null,
      active,
      allowSkip: !adminOnly && allowSkip,
      levels: adminOnly ? [{ roleId: adminRole?.id }] : levels.map((l) => {
        const [kind, id] = l.value.split(":");
        return kind === "role" ? { roleId: id } : kind === "member" ? { memberId: id } : {};
      }),
    };
    const parsed = approvalRuleSchema.safeParse(body);
    if (!parsed.success) {
      setErrors(Object.fromEntries(parsed.error.issues.map((i) => [i.path.join("."), i.message])));
      return;
    }
    setErrors({});
    setSaving(true);
    try {
      await api(rule ? `/companies/${companyId}/approval-rules/${rule.id}` : `/companies/${companyId}/approval-rules`, {
        method: rule ? "PATCH" : "POST",
        version: rule?.version,
        body,
      });
      toast.success(rule ? "Rule updated" : "Rule added");
      onSaved();
      onClose();
    } catch (e) {
      if (e instanceof ApiError && e.fieldErrors.length) setErrors(Object.fromEntries(e.fieldErrors.map((f) => [f.path, f.message])));
      else toast.error((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Drawer
      open
      onClose={onClose}
      title={rule ? "Edit approval rule" : "New approval rule"}
      description={APPROVAL_DOC_LABELS[docType]}
      width="max-w-lg"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={save} loading={saving} disabled={adminOnly && !adminRole}>
            {rule ? "Save changes" : "Add rule"}
          </Button>
        </>
      }
    >
      <div className="space-y-5">
        <Field label="Rule name" required error={errors.name}>
          {(p) => <Input {...p} value={name} onChange={(e) => setName(e.target.value)} />}
        </Field>
        {usesAmount && (
          <div className="grid grid-cols-2 gap-4">
            <Field label="From amount (₹)" error={errors.minAmount} hint="Leave empty for ₹0">
              {(p) => <Input {...p} inputMode="decimal" placeholder="0" value={minAmount} onChange={(e) => setMin(e.target.value)} />}
            </Field>
            <Field label="Up to amount (₹)" error={errors.maxAmount} hint="Leave empty for no limit">
              {(p) => <Input {...p} inputMode="decimal" placeholder="No limit" value={maxAmount} onChange={(e) => setMax(e.target.value)} />}
            </Field>
          </div>
        )}

        {adminOnly ? <p className="text-sm">Admins approve payment requests, and roles with Approve ticked for Finance (whole company).</p> : <div>
          <p className="mb-2 text-[13px] font-medium">Approvers, in order</p>
          <ol className="space-y-2">
            {levels.map((l, i) => (
              <li key={l.key} className="flex items-center gap-2">
                <span className="w-7 shrink-0 text-xs font-medium text-muted">L{i + 1}</span>
                <Select
                  aria-label={`Level ${i + 1} approver`}
                  aria-invalid={!!errors[`levels.${i}.roleId`]}
                  value={l.value}
                  onChange={(e) => setLevels((ls) => ls.map((x) => (x.key === l.key ? { ...x, value: e.target.value } : x)))}
                >
                  <option value="">Pick a role or a person</option>
                  <optgroup label="Everyone with the role">
                    {roles.data?.map((r) => (
                      <option key={r.id} value={`role:${r.id}`}>
                        {r.name}
                      </option>
                    ))}
                  </optgroup>
                  <optgroup label="A specific person">
                    {members.data?.map((m) => (
                      <option key={m.id} value={`member:${m.id}`}>
                        {m.name} ({m.role.name})
                      </option>
                    ))}
                  </optgroup>
                </Select>
                <Button variant="ghost" size="icon" className="phone:disabled:hidden" disabled={i === 0} onClick={() => move(i, -1)} aria-label="Move up">
                  <ArrowUp className="h-3.5 w-3.5" />
                </Button>
                <Button variant="ghost" size="icon" className="phone:disabled:hidden" disabled={i === levels.length - 1} onClick={() => move(i, 1)} aria-label="Move down">
                  <ArrowDown className="h-3.5 w-3.5" />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  className="phone:disabled:hidden"
                  disabled={levels.length === 1}
                  onClick={() => setLevels((ls) => ls.filter((x) => x.key !== l.key))}
                  aria-label={`Remove level ${i + 1}`}
                >
                  <X className="h-3.5 w-3.5" />
                </Button>
              </li>
            ))}
          </ol>
          {(errors.levels || Object.keys(errors).some((k) => k.startsWith("levels."))) && (
            <p className="mt-1.5 text-xs text-red-600">{errors.levels ?? "Pick a role or a person for every level"}</p>
          )}
          {levels.length < 6 && (
            <Button className="mt-2" variant="secondary" size="sm" onClick={() => setLevels((ls) => [...ls, { key: crypto.randomUUID(), value: "" }])}>
              <Plus className="h-3.5 w-3.5" /> Add level
            </Button>
          )}
        </div>}

        <div className="space-y-3 border-t border-line pt-4">
          {!adminOnly && <Checkbox
            label="Higher levels may approve first"
            description="An approver at a later level can approve without waiting for the earlier levels, skipping them."
            checked={allowSkip}
            onChange={(e) => setAllowSkip(e.target.checked)}
          />}
          <Checkbox label="Rule is on" description="Turn off to stop using this rule without deleting it." checked={active} onChange={(e) => setActive(e.target.checked)} />
        </div>
      </div>
    </Drawer>
  );
}
