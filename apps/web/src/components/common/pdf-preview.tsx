"use client";

import { ExternalLink, FileText } from "lucide-react";
import { useIsPhone } from "@/lib/use-is-phone";

/** A PDF shown in the page. Phones can't show one there (Android leaves it blank, iPhones show only the first page), so they get a button that opens it. */
export function PdfPreview({ url, name, className }: { url: string; name: string; className?: string }) {
  const phone = useIsPhone();
  if (!phone) return <iframe src={url} title={name} className={className} />;
  return (
    <div className="flex w-full flex-col items-center gap-4 px-4 py-12 text-center">
      <FileText className="h-9 w-9 text-red-600" strokeWidth={1.5} aria-hidden />
      <p className="text-sm font-medium wrap-anywhere">{name}</p>
      <a
        href={url}
        target="_blank"
        rel="noreferrer"
        className="primary-button inline-flex h-11 items-center gap-2 rounded-[10px] border border-brand-700/50 bg-brand-600 px-5 text-sm font-semibold text-white"
      >
        <ExternalLink className="h-4 w-4" aria-hidden /> Open PDF
      </a>
    </div>
  );
}
