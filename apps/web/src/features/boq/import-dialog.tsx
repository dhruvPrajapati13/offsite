"use client";

import { useState } from "react";
import { Download, FileSpreadsheet } from "lucide-react";
import { toast } from "sonner";
import type { BoqImportPreview } from "@offsite/shared";
import { api, downloadFile } from "@/lib/api";
import { useCompanyId } from "@/lib/company";
import { formatINR } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Drawer } from "@/components/ui/overlay";
import { boqBase, useInvalidateBoq } from "./api";

/** Reads an Excel file, shows every row with its problems, and adds the items only when confirmed. */
export function ImportDrawer({ projectId, boqId, onClose }: { projectId: string; boqId: string; onClose: () => void }) {
  const companyId = useCompanyId();
  const invalidate = useInvalidateBoq();
  const base = boqBase(companyId, projectId);
  const [preview, setPreview] = useState<BoqImportPreview | null>(null);
  const [busy, setBusy] = useState(false);
  const good = preview?.rows.filter((r) => !r.errors.length) ?? [];

  async function run(work: () => Promise<void>) {
    setBusy(true);
    try {
      await work();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const read = (file: File) =>
    run(async () => {
      const body = new FormData();
      body.append("file", file);
      setPreview(await api<BoqImportPreview>(`${base}/${boqId}/import/preview`, { method: "POST", body }));
    });
  const confirm = () =>
    run(async () => {
      const { count } = await api<{ count: number }>(`${base}/${boqId}/import`, { method: "POST", body: { rows: good.map((r) => r.data) } });
      await invalidate();
      toast.success(`${count} item${count === 1 ? "" : "s"} added`);
      onClose();
    });

  return (
    <Drawer
      open
      onClose={onClose}
      title="Import from Excel"
      description="Nothing is saved until you confirm."
      width="max-w-4xl"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          {preview && (
            <Button onClick={confirm} loading={busy} disabled={!good.length}>
              {preview.errorCount ? `Add ${good.length} good row${good.length === 1 ? "" : "s"}, skip ${preview.errorCount}` : `Add ${good.length} item${good.length === 1 ? "" : "s"}`}
            </Button>
          )}
        </>
      }
    >
      <div className="space-y-5 text-sm">
        <div className="flex flex-wrap items-center gap-3">
          <Button variant="secondary" onClick={() => run(() => downloadFile(`${base}/import-template`, "BOQ-template.xlsx"))}><Download className="h-4 w-4" /> Download template</Button>
          <label className="inline-flex h-10 cursor-pointer items-center gap-2 rounded-[10px] border border-line-strong bg-white px-4 font-semibold shadow-xs focus-within:ring-3 focus-within:ring-brand-500/15 hover:bg-ink-50">
            <FileSpreadsheet className="h-4 w-4" /> {busy && !preview ? "Reading…" : preview ? "Pick another file" : "Pick the filled file"}
            <input
              type="file"
              accept=".xlsx"
              className="sr-only"
              aria-label="Excel file"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (file) void read(file);
              }}
            />
          </label>
        </div>
        {preview && (
          <>
            <p className={preview.errorCount ? "rounded-lg bg-amber-50 px-3 py-2 text-amber-900" : "rounded-lg bg-emerald-50 px-3 py-2 text-emerald-800"}>
              {preview.rows.length} row{preview.rows.length === 1 ? "" : "s"} read{preview.errorCount ? `, ${preview.errorCount} with problems. Fix them in Excel and pick the file again, or add only the good rows.` : `, all good. Total ${formatINR(preview.total)} before GST.`}
            </p>
            <div className="overflow-x-auto rounded-lg border border-line">
              <table className="w-full min-w-[640px]">
                <thead>
                  <tr className="border-b border-line text-left text-xs text-muted">
                    {["Row", "Section", "Item", "Unit", "Amount", "Problem"].map((h, i) => <th key={h} className={cn("px-3 py-2 font-medium", i === 0 && "phone:sticky phone:left-0 phone:bg-white")}>{h}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {preview.rows.map((r) => (
                    <tr key={r.row} className={`border-b border-line align-top last:border-0 ${r.errors.length ? "bg-red-50/60" : ""}`}>
                      <td className="num px-3 py-2 text-muted phone:sticky phone:left-0 phone:bg-white">{r.row}</td>
                      <td className="px-3 py-2">{r.data.section ?? "—"}</td>
                      <td className="px-3 py-2">{r.data.code ? `${r.data.code} · ` : ""}{r.data.name || "—"}</td>
                      <td className="px-3 py-2">{r.data.unit || "—"}</td>
                      <td className="num px-3 py-2">{r.errors.length ? "—" : formatINR(r.amount)}</td>
                      <td className="px-3 py-2 text-red-700">{r.errors.map((e) => <span key={e} className="block">{e}</span>)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
    </Drawer>
  );
}
