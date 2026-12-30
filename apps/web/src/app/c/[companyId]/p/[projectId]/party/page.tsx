"use client";

import { useParams } from "next/navigation";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { Plus, Users } from "lucide-react";
import { PARTY_TYPES, PARTY_TYPE_LABELS, partyTypeLabel, type PartyType } from "@offsite/shared";
import { api } from "@/lib/api";
import { usePermission } from "@/lib/company";
import { formatDate, formatINR } from "@/lib/format";
import { useIsPhone } from "@/lib/use-is-phone";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/form";
import { SearchSelect } from "@/components/ui/search-select";
import { ConfirmDialog, Dialog, Drawer } from "@/components/ui/overlay";
import { Badge, Card, EmptyState, ErrorState, RowMenu, Spinner } from "@/components/ui/misc";
import { pickable, useInvalidateParties, useParties, usePartyLedger, useProjectParties, type Party, type ProjectParty } from "@/features/parties/api";
import { PartyFormDrawer } from "@/features/parties/lazy";

const TYPE_TONE: Record<PartyType, "blue" | "amber" | "brand" | "neutral" | "green"> = {
  client: "blue",
  vendor: "amber",
  subcontractor: "brand",
  labour_contractor: "neutral",
  staff: "green",
  worker: "green",
};

export default function PartyTab() {
  const { companyId, projectId } = useParams<{ companyId: string; projectId: string }>();
  const canViewMoney = usePermission("finance", "view");
  const canEditParty = usePermission("finance", "edit");
  const canEditProject = usePermission("project", "edit");
  const canCreateParty = usePermission("finance", "create");
  const canLink = canEditProject || canCreateParty;
  const phone = useIsPhone();
  const parties = useProjectParties(projectId);
  const invalidate = useInvalidateParties();

  const [type, setType] = useState<PartyType | "">("");
  const [adding, setAdding] = useState(false);
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<Party | null>(null);
  const [ledgerFor, setLedgerFor] = useState<ProjectParty | null>(null);
  const [removing, setRemoving] = useState<ProjectParty | null>(null);
  const [busy, setBusy] = useState(false);

  const base = `/companies/${companyId}/projects/${projectId}/parties`;
  const rows = useMemo(() => (parties.data ?? []).filter((p) => !type || p.type === type), [parties.data, type]);
  const counts = useMemo(() => {
    const c: Partial<Record<PartyType, number>> = {};
    for (const p of parties.data ?? []) c[p.type] = (c[p.type] ?? 0) + 1;
    return c;
  }, [parties.data]);

  async function link(partyId: string) {
    await api(base, { method: "POST", body: { partyId } });
    await invalidate();
  }

  async function remove() {
    if (!removing) return;
    setBusy(true);
    try {
      await api(`${base}/${removing.id}`, { method: "DELETE" });
      await invalidate();
      toast.success(`${removing.name} removed from this project`);
      setRemoving(null);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter by party type">
          <Chip active={!type} onClick={() => setType("")}>
            All <span className="text-muted">{parties.data?.length ?? 0}</span>
          </Chip>
          {PARTY_TYPES.map((t) => (
            <Chip key={t} active={type === t} onClick={() => setType(t)}>
              {PARTY_TYPE_LABELS[t]} <span className="text-muted">{counts[t] ?? 0}</span>
            </Chip>
          ))}
        </div>
        {canLink && (
          <Button className="phone:w-full" onClick={() => setAdding(true)}>
            <Plus className="h-4 w-4" /> Add party
          </Button>
        )}
      </div>

      <Card>
        {parties.isLoading ? (
          <Spinner label="Loading parties" />
        ) : parties.error ? (
          <ErrorState error={parties.error} onRetry={() => parties.refetch()} />
        ) : !rows.length ? (
          <EmptyState icon={<Users className="h-5 w-5" />} title={type ? `No ${PARTY_TYPE_LABELS[type].toLowerCase()}s on this project` : "No parties on this project yet"}>
            Add the client, vendors and contractors you work with here. Parties are also added when you record a transaction with them.
          </EmptyState>
        ) : (
          <div className="overflow-x-auto">
            <table className="card-table w-full text-sm">
              <thead>
                <tr className="border-b border-line text-left text-xs text-muted">
                  <th className="px-4 py-2.5 font-medium">Party</th>
                  <th className="px-4 py-2.5 font-medium">Phone</th>
                  <th className="hidden px-4 py-2.5 font-medium lg:table-cell">GSTIN</th>
                  {canViewMoney && (
                    <>
                      <th className="px-4 py-2.5 text-right font-medium">Billed</th>
                      <th className="px-4 py-2.5 text-right font-medium">Paid</th>
                      <th className="px-4 py-2.5 text-right font-medium">Balance</th>
                    </>
                  )}
                  <th className="w-12" />
                </tr>
              </thead>
              <tbody>
                {rows.map((p) => (
                  <tr key={p.id} onClick={phone && canViewMoney ? () => setLedgerFor(p) : undefined} className="border-b border-line last:border-0 hover:bg-surface/70">
                    <td data-cell="title" className="px-4 py-2.5">
                      <p className="font-medium">{p.name}</p>
                      <Badge tone={TYPE_TONE[p.type]} className="mt-0.5">
                        {partyTypeLabel(p)}
                      </Badge>
                    </td>
                    <td data-cell={p.phone ? "meta" : undefined} className="px-4 py-2.5 text-muted">{p.phone ?? "—"}</td>
                    <td className="hidden px-4 py-2.5 font-mono text-xs text-muted lg:table-cell">{p.gstin ?? "—"}</td>
                    {canViewMoney && (
                      <>
                        <td data-cell="meta" data-before="Billed" className="num px-4 py-2.5 text-right phone:-order-1">{formatINR(p.billed)}</td>
                        <td data-cell="status" data-before="Paid" className="num px-4 py-2.5 text-right phone:-order-1 phone:text-muted">{formatINR(p.paid)}</td>
                        <td data-cell="amount" className="px-4 py-2.5 text-right">
                          <Balance value={p.balance} type={p.type} />
                        </td>
                      </>
                    )}
                    <td data-cell="menu" className="px-2">
                      <RowMenu
                        items={[
                          { label: "View ledger", onClick: () => setLedgerFor(p), hidden: !canViewMoney },
                          { label: "Edit party", onClick: () => setEditing(p), hidden: !canEditParty },
                          { label: "Remove from project", danger: true, onClick: () => setRemoving(p), hidden: !canLink },
                        ]}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <AddPartyDialog
        open={adding}
        linkedIds={new Set((parties.data ?? []).map((p) => p.id))}
        canCreate={canCreateParty}
        onClose={() => setAdding(false)}
        onCreateNew={() => {
          setAdding(false);
          setCreating(true);
        }}
        onLink={async (partyId) => {
          await link(partyId);
          toast.success("Party added to this project");
        }}
      />
      {(!parties.isLoading || creating) && (
        <>
          <PartyFormDrawer
            open={creating}
            onClose={() => setCreating(false)}
            defaultType={type || undefined}
            onSaved={async (p) => {
              try {
                await link(p.id);
              } catch (e) {
                toast.error((e as Error).message);
              }
            }}
          />
          <PartyFormDrawer open={!!editing} party={editing ?? undefined} onClose={() => setEditing(null)} />
        </>
      )}
      <LedgerDrawer projectId={projectId} party={ledgerFor} onClose={() => setLedgerFor(null)} />
      <ConfirmDialog
        open={!!removing}
        onClose={() => setRemoving(null)}
        onConfirm={remove}
        loading={busy}
        danger
        title="Remove party from project?"
        confirmLabel="Remove"
        message={
          <>
            <strong className="text-text">{removing?.name}</strong> stays in your company’s party list. Parties with transactions on this project can’t be removed.
          </>
        }
      />
    </div>
  );
}

function Chip({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[13px] transition-colors phone:py-2",
        active ? "border-brand-300 bg-brand-50 font-medium text-brand-700" : "border-line bg-white text-text hover:bg-surface",
      )}
    >
      {children}
    </button>
  );
}

/**
 * Positive: the party owes us; negative: we owe them. Money the client paid ahead of invoices (or we paid a
 * supplier ahead of bills) is an advance, so it's labelled that way rather than as a debt.
 */
function Balance({ value, type }: { value: number | null; type: PartyType }) {
  if (value === null) return <span className="text-muted">—</span>;
  if (value === 0) return <span className="text-xs text-muted">Settled</span>;
  if (value < 0 && type === "client") {
    return <span className="num whitespace-nowrap font-medium text-amber-700">Advance received {formatINR(-value)}</span>;
  }
  if (value > 0 && type !== "client") {
    return <span className="num whitespace-nowrap font-medium text-amber-700">Advance paid {formatINR(value)}</span>;
  }
  return value > 0 ? (
    <span className="num whitespace-nowrap font-medium text-emerald-700">To receive {formatINR(value)}</span>
  ) : (
    <span className="num whitespace-nowrap font-medium text-red-700">To pay {formatINR(-value)}</span>
  );
}

function AddPartyDialog({
  open,
  linkedIds,
  canCreate,
  onClose,
  onCreateNew,
  onLink,
}: {
  open: boolean;
  linkedIds: Set<string>;
  canCreate: boolean;
  onClose: () => void;
  onCreateNew: () => void;
  onLink: (partyId: string) => Promise<void>;
}) {
  const all = useParties();
  const [partyId, setPartyId] = useState("");
  const [saving, setSaving] = useState(false);
  const available = pickable(all.data).filter((p) => !linkedIds.has(p.id));

  async function save() {
    if (!partyId) return;
    setSaving(true);
    try {
      await onLink(partyId);
      setPartyId("");
      onClose();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Add party to project"
      footer={
        <>
          {canCreate && (
            <Button variant="ghost" className="mr-auto" onClick={onCreateNew}>
              <Plus className="h-4 w-4" /> New party
            </Button>
          )}
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={save} loading={saving} disabled={!partyId}>
            Add
          </Button>
        </>
      }
    >
      <div className="text-text">
        {all.isLoading ? (
          <Spinner label="Loading parties" />
        ) : available.length ? (
          <Field label="Party">
            {(p) => (
              <SearchSelect
                {...p}
                value={partyId}
                onChange={setPartyId}
                autoFocus
                placeholder="Pick a party"
                searchPlaceholder="Search parties"
                options={PARTY_TYPES.flatMap((t) =>
                  available.filter((x) => x.type === t).map((x) => ({ value: x.id, label: x.name, hint: x.role?.name, group: PARTY_TYPE_LABELS[t] })),
                )}
              />
            )}
          </Field>
        ) : (
          <p className="text-sm text-muted">Every company party is already on this project{canCreate ? ". Create a new one." : "."}</p>
        )}
      </div>
    </Dialog>
  );
}

function LedgerDrawer({ projectId, party, onClose }: { projectId: string; party: ProjectParty | null; onClose: () => void }) {
  const ledger = usePartyLedger(projectId, party?.id ?? null);
  const data = ledger.data;
  return (
    <Drawer open={!!party} onClose={onClose} title={party ? `${party.name} · ledger` : "Ledger"} description="Transactions with this party on this project" width="max-w-2xl">
      {ledger.isLoading ? (
        <Spinner label="Loading ledger" />
      ) : ledger.error || !data ? (
        <ErrorState error={ledger.error} onRetry={() => ledger.refetch()} />
      ) : (
        <div className="space-y-4">
          <div className="flex items-center justify-between rounded-lg bg-surface px-4 py-3 text-sm">
            <span className="text-muted">Balance</span>
            <Balance value={data.balance} type={data.party.type} />
          </div>
          {!data.entries.length ? (
            <EmptyState title="No transactions yet" />
          ) : (
            <div className="overflow-x-auto rounded-lg border border-line">
              <table className="card-table w-full text-sm">
                <thead>
                  <tr className="border-b border-line text-left text-xs text-muted">
                    <th className="px-3 py-2 font-medium">Date</th>
                    <th className="px-3 py-2 font-medium">Type</th>
                    <th className="px-3 py-2 font-medium">Reference</th>
                    <th className="px-3 py-2 text-right font-medium" title="Raises what the party owes you">
                      Debit
                    </th>
                    <th className="px-3 py-2 text-right font-medium" title="Raises what you owe the party">
                      Credit
                    </th>
                    <th className="px-3 py-2 text-right font-medium">Balance</th>
                  </tr>
                </thead>
                <tbody>
                  {data.entries.map((e) => (
                    <tr key={e.id} className="border-b border-line last:border-0">
                      <td data-cell="meta" className="whitespace-nowrap px-3 py-2 text-muted">{formatDate(e.date)}</td>
                      <td data-cell="title" className="px-3 py-2">{e.label}</td>
                      <td data-cell={e.reference ? "meta" : undefined} className="px-3 py-2 text-muted">{e.reference ?? "—"}</td>
                      <td data-cell={e.debit ? "amount" : undefined} data-before="Debit" className="num px-3 py-2 text-right">{e.debit ? formatINR(e.debit, true) : ""}</td>
                      <td data-cell={e.credit ? "amount" : undefined} data-before="Credit" className="num px-3 py-2 text-right">{e.credit ? formatINR(e.credit, true) : ""}</td>
                      <td data-cell="status" data-before="Balance" className={cn("num whitespace-nowrap px-3 py-2 text-right font-medium", e.balance > 0 ? "text-emerald-700" : e.balance < 0 ? "text-red-700" : "")}>
                        {formatINR(Math.abs(e.balance), true)} {e.balance > 0 ? "Dr" : e.balance < 0 ? "Cr" : ""}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="text-xs text-muted">Dr: the party owes you. Cr: you owe the party.</p>
        </div>
      )}
    </Drawer>
  );
}
