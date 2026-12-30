"use client";

import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { useCompanyProfile } from "@/features/settings/api";

/** Only the sheet is printed. */
const PRINT_CSS = `
@media print {
  @page { size: A4; margin: 12mm; }
  body * { visibility: hidden !important; }
  #bill, #bill * { visibility: visible !important; }
  #bill { position: absolute; inset: 0 auto auto 0; width: 100%; box-shadow: none !important; border: 0 !important; padding: 0 !important; }
}`;

/** A document on the company's letterhead (bill, order), printed on its own. `printOnly` keeps it off the screen. */
export function PrintSheet({ title, number, meta, signature, printOnly, children }: { title: string; number: ReactNode; meta?: ReactNode; signature?: boolean; printOnly?: boolean; children: ReactNode }) {
  const company = useCompanyProfile().data;
  return (
    <>
      <style>{PRINT_CSS}</style>
      <article id="bill" className={cn("rounded-xl border border-line bg-white p-5 text-sm text-text shadow-xs phone:p-4 sm:p-8", printOnly && "hidden print:block")}>
        <header className="flex flex-wrap items-start justify-between gap-6 border-b border-line pb-5">
          <div className="flex items-start gap-3">
            {company?.logoUrl && <img src={company.logoUrl} alt="" className="h-12 w-12 rounded object-contain" />}
            <div>
              <h1 className="text-lg font-semibold">{company?.name}</h1>
              {company?.address && <p className="max-w-sm text-xs text-muted">{company.address}</p>}
              {company?.gstin && <p className="text-xs text-muted">GSTIN {company.gstin}</p>}
            </div>
          </div>
          <div className="sm:text-right">
            <p className="text-base font-semibold">{title}</p>
            <p>{number}</p>
            {meta && <p className="text-xs text-muted">{meta}</p>}
          </div>
        </header>
        {children}
        {signature && company?.signatureUrl && (
          <footer className="mt-8 flex justify-end">
            <div className="text-center text-xs text-muted"><img src={company.signatureUrl} alt="" className="ml-auto h-12 object-contain" />Authorised signatory, {company.name}</div>
          </footer>
        )}
      </article>
    </>
  );
}

/** Who the document is to, and what for. */
export function SheetParty({ label, name, address, gstin, phone, right }: { label: string; name: ReactNode; address?: string | null; gstin?: string | null; phone?: string | null; right?: boolean }) {
  return (
    <div className={cn(right && "sm:text-right")}>
      <p className="text-xs text-muted">{label}</p>
      <p className="font-medium">{name}</p>
      {address && <p className="whitespace-pre-wrap text-xs text-muted">{address}</p>}
      {gstin && <p className="text-xs text-muted">GSTIN {gstin}</p>}
      {phone && <p className="text-xs text-muted">{phone}</p>}
    </div>
  );
}
