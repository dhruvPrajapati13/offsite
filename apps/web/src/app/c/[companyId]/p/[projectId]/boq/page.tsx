"use client";

import { useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { ClipboardList, Plus } from "lucide-react";
import { round2 } from "@offsite/shared";
import { usePermission } from "@/lib/company";
import { formatDate, formatINR, formatINRShort } from "@/lib/format";
import { RequirePermission } from "@/components/common/guard";
import { Button } from "@/components/ui/button";
import { Card, EmptyState, ErrorState, ProgressBar, segItem, segTrack, Spinner } from "@/components/ui/misc";
import { useBoqs } from "@/features/boq/api";
import { BoqStatusBadge, Figure } from "@/features/boq/bits";
import { BoqFormDrawer } from "@/features/boq/boq-form";
import { BudgetPanel } from "@/features/boq/budget";

export default function BoqPage() {
  return (
    <RequirePermission module="boq">
      <Boqs />
    </RequirePermission>
  );
}

function Boqs() {
  const { projectId } = useParams<{ projectId: string }>();
  const [tab, setTab] = useState<"boq" | "budget">("boq");
  const canCreate = usePermission("boq", "create");
  const [adding, setAdding] = useState(false);
  const router = useRouter();
  const { companyId } = useParams<{ companyId: string }>();
  const base = `/c/${companyId}/p/${projectId}/boq`;
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className={segTrack} role="tablist" aria-label="BOQ and budget">
          {([["boq", "Bills of quantities"], ["budget", "Budget"]] as const).map(([k, label]) => (
            <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={segItem(tab === k)}>{label}</button>
          ))}
        </div>
        {tab === "boq" && canCreate && <Button className="phone:w-full" onClick={() => setAdding(true)}><Plus className="h-4 w-4" /> New BOQ</Button>}
      </div>
      {tab === "budget" ? <BudgetPanel projectId={projectId} /> : <List projectId={projectId} base={base} />}
      {adding && <BoqFormDrawer projectId={projectId} onClose={() => setAdding(false)} onSaved={(id) => router.push(`${base}/${id}`)} />}
    </div>
  );
}

function List({ projectId, base }: { projectId: string; base: string }) {
  const boqs = useBoqs(projectId);
  if (boqs.isLoading) return <Spinner />;
  if (boqs.error || !boqs.data) return <ErrorState error={boqs.error} onRetry={() => boqs.refetch()} />;
  if (!boqs.data.length) {
    return (
      <Card>
        <EmptyState icon={<ClipboardList />} title="No BOQ yet">
          List the work with quantities and rates. Once the client agrees, link items to tasks and bill the work as it gets done.
        </EmptyState>
      </Card>
    );
  }
  const sum = (k: "value" | "workDone" | "billed" | "unbilled") => round2(boqs.data.reduce((s, b) => s + b.totals[k], 0));
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Figure label="BOQ value" value={formatINRShort(sum("value"))} hint="Before GST, drafts included" />
        <Figure label="Work done" value={formatINRShort(sum("workDone"))} hint={sum("value") ? `${((sum("workDone") / sum("value")) * 100).toFixed(1)}% of the value` : undefined} />
        <Figure label="Billed" value={formatINRShort(sum("billed"))} hint="Before GST" />
        <Figure label="Done, not billed" value={formatINRShort(sum("unbilled"))} hint={sum("unbilled") < 0 ? "Billed ahead of the work" : "Ready to bill"} />
      </div>
      <Card>
        <ul className="divide-y divide-line">
          {boqs.data.map((b) => (
            <li key={b.id}>
              <Link href={`${base}/${b.id}`} className="grid gap-3 px-5 py-4 hover:bg-surface/70 phone:grid-cols-[1fr_auto] phone:gap-2 phone:px-4 phone:py-3 md:grid-cols-[1fr_auto_auto] md:items-center">
                <div className="min-w-0 phone:col-span-2">
                  <p className="flex flex-wrap items-center gap-2 font-medium">{b.title} <BoqStatusBadge boq={b} /></p>
                  <p className="mt-0.5 text-xs text-muted">{b.number} · {formatDate(b.date)}{b.client ? ` · ${b.client.name}` : ""} · {b.itemCount} item{b.itemCount === 1 ? "" : "s"}</p>
                </div>
                <ProgressBar value={b.totals.progress} />
                <p className="num font-semibold md:w-36 md:text-right">{formatINR(b.totals.value)}</p>
              </Link>
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}
