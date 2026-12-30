"use client";

import { useState } from "react";
import { Search, Truck } from "lucide-react";
import { formatDate } from "@/lib/format";
import { useOpenParam } from "@/lib/use-open-param";
import { Badge, Card, EmptyState, ErrorState, Spinner } from "@/components/ui/misc";
import { Input, Select } from "@/components/ui/form";
import { fmtQty } from "@/features/boq/bits";
import { useEquipment } from "./api";
import { EquipmentAlerts, EquipmentDrawer } from "./equipment-detail";

/** The register, or the machines on one project. */
export function EquipmentList({ projectId }: { projectId?: string }) {
  const list = useEquipment({ projectId });
  const [openId, setOpenId] = useOpenParam();
  const [search, setSearch] = useState("");
  const [show, setShow] = useState("active");
  const q = search.trim().toLowerCase();
  const rows = (list.data ?? []).filter((e) => {
    if (q && ![e.name, e.code, e.category, e.make, e.model].some((x) => x?.toLowerCase().includes(q))) return false;
    if (show === "active") return e.active;
    if (show === "attention") return e.alerts.length > 0;
    if (show === "idle") return e.active && !e.project;
    return show === "inactive" ? !e.active : true;
  });
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2 phone:flex-nowrap">
        <div className="relative w-64 phone:min-w-0 phone:flex-1">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-muted" aria-hidden />
          <Input className="pl-9" placeholder="Search equipment" aria-label="Search equipment" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <Select className="w-48 phone:w-36 phone:shrink-0" aria-label="Show" value={show} onChange={(e) => setShow(e.target.value)}>
          <option value="active">Active</option>
          <option value="attention">Needs attention</option>
          {!projectId && <option value="idle">Not on a project</option>}
          <option value="inactive">Inactive</option>
          <option value="all">All</option>
        </Select>
      </div>
      <Card>
        {list.isLoading ? <Spinner /> : list.error ? <ErrorState error={list.error} onRetry={() => list.refetch()} /> : !rows.length ? (
          <EmptyState icon={<Truck />} title={list.data?.length ? "Nothing matches" : projectId ? "No equipment on this project" : "No equipment yet"}>
            {!list.data?.length && (projectId ? "Send a machine here from the company’s equipment register." : "Add owned and rented machines to track where they are, their readings, fuel, papers and service.")}
          </EmptyState>
        ) : (
          <ul className="divide-y divide-line">
            {rows.map((e) => (
              <li key={e.id}>
                <button type="button" onClick={() => setOpenId(e.id)} className="grid w-full gap-2 px-5 py-4 text-left text-sm hover:bg-surface/70 phone:px-4 phone:py-3 sm:grid-cols-[1fr_auto] sm:items-center">
                  <span className="min-w-0">
                    <span className="flex flex-wrap items-center gap-2 font-medium">{e.name} <Badge tone={e.ownership === "owned" ? "blue" : "amber"}>{e.ownership === "owned" ? "Owned" : "Rented"}</Badge>{!e.active && <Badge>Inactive</Badge>}</span>
                    <span className="mt-0.5 block text-xs text-muted">{[e.code, e.category, !projectId && (e.project?.name ?? "Not on a project"), e.vendor && `from ${e.vendor.name}`].filter(Boolean).join(" · ")}</span>
                    <span className="mt-1 block"><EquipmentAlerts alerts={e.alerts} /></span>
                  </span>
                  <span className="text-xs text-muted sm:text-right">
                    {e.lastReading ? <><span className="num block text-sm font-medium text-text">{fmtQty(e.lastReading.closing ?? e.lastReading.quantity)} {e.unit}</span>{formatDate(e.lastReading.date)}</> : "No readings"}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </Card>
      <EquipmentDrawer id={openId} onClose={() => setOpenId(null)} />
    </div>
  );
}
