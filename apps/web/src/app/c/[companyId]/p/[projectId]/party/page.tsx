"use client";

import { useParams } from "next/navigation";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { Plus, Users } from "lucide-react";
import { PARTY_TYPES, PARTY_TYPE_LABELS, partyTypeLabel } from "@offsite/shared";
import { api } from "@/lib/api";
import { usePermission } from "@/lib/company";
import { formatDate, formatINR } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/form";
import { SearchSelect } from "@/components/ui/search-select";
import { ConfirmDialog, Dialog, Drawer } from "@/components/ui/overlay";
import { Card, EmptyState, ErrorState, Spinner } from "@/components/ui/misc";
import { pickable, useInvalidateParties, useParties, usePartyLedger, useProjectParties, type Party, type ProjectParty } from "@/features/parties/api";
import { PartyFormDrawer } from "@/features/parties/lazy";
import { PartyBalance, PartyFilterBar, PartyTable, PartyTotals, usePartyFilter } from "@/features/parties/party-list";

export default function PartyTab() {
  const { companyId, projectId } = useParams<{ companyId: string; projectId: string }>();
  const canViewMoney = usePermission("finance", "view");
  const canEditParty = usePermission("finance", "edit");
  const canEditProject = usePermission("project", "edit");
  const canCreateParty = usePermission("finance", "create");
  const canLink = canEditProject || canCreateParty;
  const parties = useProjectParties(projectId);
  const invalidate = useInvalidateParties();

  const [adding, setAdding] = useState(false);
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<Party | null>(null);
  const [ledgerFor, setLedgerFor] = useState<ProjectParty | null>(null);
  const [removing, setRemoving] = useState<ProjectParty | null>(null);
  const [busy, setBusy] = useState(false);

  const base = `/companies/${companyId}/projects/${projectId}/parties`;
  const all = useMemo(() => parties.data ?? [], [parties.data]);
  const { rows, filter, set } = usePartyFilter(all);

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
      <div className="flex flex-wrap items-center gap-3">
        <PartyFilterBar parties={all} filter={filter} set={set} money={canViewMoney} />
        {canLink && (
          <Button className="ml-auto phone:w-full" onClick={() => setAdding(true)}>
            <Plus className="h-4 w-4" /> Add party
          </Button>
        )}
        {canViewMoney && parties.data && <PartyTotals parties={all} picked={filter.status} onPick={(status) => set({ status })} />}
      </div>

      {parties.isLoading || parties.error || !rows.length ? (
        <Card>
          {parties.isLoading ? (
            <Spinner label="Loading parties" />
          ) : parties.error ? (
            <ErrorState error={parties.error} onRetry={() => parties.refetch()} />
          ) : all.length ? (
            <EmptyState icon={<Users className="h-5 w-5" />} title="No parties match">
              Try a different search or filter.
            </EmptyState>
          ) : (
            <EmptyState icon={<Users className="h-5 w-5" />} title="No parties on this project yet">
              Add the client, vendors and contractors you work with here. Parties are also added when you record a transaction with them.
            </EmptyState>
          )}
        </Card>
      ) : (
        <PartyTable
          rows={rows}
          money={canViewMoney}
          onOpen={canViewMoney ? setLedgerFor : undefined}
          actions={(p) => [
            { label: "View ledger", onClick: () => setLedgerFor(p), hidden: !canViewMoney },
            { label: "Edit party", onClick: () => setEditing(p), hidden: !canEditParty },
            { label: "Remove from project", danger: true, onClick: () => setRemoving(p), hidden: !canLink },
          ]}
        />
      )}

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
    <Drawer open={!!party} onClose={onClose} title={party?.name ?? "Ledger"} description={party ? [partyTypeLabel(party), party.phone, party.gstin && `GSTIN ${party.gstin}`].filter(Boolean).join(" · ") : undefined} width="max-w-2xl">
      {ledger.isLoading ? (
        <Spinner label="Loading ledger" />
      ) : ledger.error || !data ? (
        <ErrorState error={ledger.error} onRetry={() => ledger.refetch()} />
      ) : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 rounded-lg bg-surface px-4 py-3 text-sm">
            {party && <PartyBalance party={{ ...party, balance: data.balance }} />}
            <span className="num text-muted">
              Billed {formatINR(party?.billed)} · Paid {formatINR(party?.paid)}
            </span>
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
