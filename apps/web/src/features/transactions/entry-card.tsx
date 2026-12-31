"use client";

import Link from "next/link";
import { Check, ChevronRight, ExternalLink, UserRound } from "lucide-react";
import { amountInWords, BILL_PAYMENT_STATUS_LABELS, OTHER_PARTY_LABEL, partyTypeLabel, type PartyType } from "@offsite/shared";
import { useCompany, usePermission } from "@/lib/company";
import { formatDate, formatMoney } from "@/lib/format";
import { Avatar, Badge } from "@/components/ui/misc";
import { ApprovalBadge } from "@/features/approvals/components";
import { BILL_STATUS_TONE, type Transaction } from "./api";

interface Side {
  label: string;
  name: string;
  /** What they are, or where the money came from: "Client", "Petty cash", "ICICI Current". */
  hint?: string | null;
  company?: boolean;
  /** Their ledger can be opened. */
  partyId?: string;
}

type EntryParty = { id: string; name: string; type: PartyType; role?: { name: string } | null };

/** What the amount is, and who it goes from and to. Entries that aren't between two sides have one, or none. */
function flowOf(t: Transaction, companyName: string): { amount: string; from?: Side; to?: Side } {
  const party = (label: string, p: EntryParty | null | undefined = t.party): Side =>
    p ? { label, name: p.name, hint: partyTypeLabel(p), partyId: p.id } : { label, name: t.otherParty ? OTHER_PARTY_LABEL : "Not named" };
  const company = (label: string): Side => ({ label, name: companyName, hint: t.account?.name, company: true });
  // Petty cash that someone holds pays instead of a company account.
  const payer: Side = t.chargedTo ? { ...party("Paid by", t.chargedTo), hint: "Petty cash" } : company("Paid by");

  // Money between the company and the person looking, from their side.
  if (t.myType) {
    const me: Side = { label: t.myType === "payment_in" ? "Received by" : "Paid by", name: t.party?.name ?? "You" };
    const other: Side = { label: t.myType === "payment_in" ? "Received from" : "Returned to", name: t.createdByName ?? "Company (office)" };
    return t.myType === "payment_in" ? { amount: "Amount received", from: other, to: me } : { amount: "Amount paid", from: me, to: other };
  }
  switch (t.type) {
    case "payment_in":
      return { amount: "Amount received", from: party("Received from"), to: company("Received by") };
    case "payment_out":
    case "expense":
      return { amount: "Amount paid", from: payer, to: party("Paid to") };
    case "party_payment":
      return { amount: "Amount paid", from: party("Paid by", t.chargedTo), to: party("Paid to") };
    case "salary":
    case "salary_advance":
      return { amount: "Amount paid", from: company("Paid by"), to: { label: "Paid to", name: t.party?.name ?? "Staff" } };
    case "purchase":
      return { amount: "Bill amount", from: party("Billed by"), to: company("Billed to") };
    case "sales_invoice":
      return { amount: "Invoice amount", from: company("Billed by"), to: party("Billed to") };
    default:
      return { amount: "Amount", from: t.party ? party("Party") : undefined };
  }
}

/** The top of an entry: the amount in figures and words, where it stands, and who paid whom. */
export function EntryCard({ entry: t, linkParty = true }: { entry: Transaction; linkParty?: boolean }) {
  const company = useCompany();
  const canOpenParty = usePermission("companyFinance", "view") && linkParty;
  const { amount, from, to } = flowOf(t, company?.name ?? "Company");
  const number = t.number ?? t.reference;
  const side = (s: Side) => (
    <SideBox side={s} logo={s.company ? company?.logoUrl : undefined} href={canOpenParty && s.partyId && company ? `/c/${company.id}/finance/parties?party_id=${s.partyId}` : undefined} />
  );
  return (
    <section aria-label="Summary" className="rounded-2xl bg-surface p-4 ring-1 ring-line ring-inset phone:p-3">
      <div className="flex items-baseline justify-between gap-3 text-[13px] text-text-2">
        <span className="shrink-0">{formatDate(t.date)}</span>
        {number && <span className="min-w-0 truncate font-medium">No. {number}</span>}
      </div>
      <div className="px-2 pt-4 pb-5 text-center">
        <p className="text-xs font-medium tracking-wide text-muted uppercase">{amount}</p>
        <p className="num mt-1 text-3xl font-semibold tracking-[-0.02em]">{formatMoney(t.total)}</p>
        <p className="mx-auto mt-1 max-w-sm text-xs text-balance text-text-2">{amountInWords(t.total)}</p>
        <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
          {t.approvalStatus === "approved" ? (
            <Badge tone="green">
              <Check className="h-3 w-3" strokeWidth={3} aria-hidden /> Approved
            </Badge>
          ) : (
            <ApprovalBadge status={t.approvalStatus} />
          )}
          {t.billPayment && <Badge tone={BILL_STATUS_TONE[t.billPayment.status]}>{BILL_PAYMENT_STATUS_LABELS[t.billPayment.status]}</Badge>}
        </div>
      </div>
      {from && (
        <div className="flex items-stretch">
          {side(from)}
          {to && (
            <>
              <span className="flex shrink-0 items-center text-ink-400" aria-hidden>
                <span className="w-6 border-t-2 border-dotted border-current phone:w-1.5" />
                <ChevronRight className="-ml-1.5 h-4 w-4" />
              </span>
              {side(to)}
            </>
          )}
        </div>
      )}
    </section>
  );
}

function SideBox({ side: s, logo, href }: { side: Side; logo?: string | null; href?: string }) {
  return (
    <div className="min-w-0 flex-1 rounded-xl bg-white px-3 py-2.5 ring-1 ring-line ring-inset">
      <div className="flex items-center justify-between gap-2">
        <p className="text-[11px] font-medium tracking-wide text-muted uppercase">{s.label}</p>
        {href && (
          <Link
            href={href}
            aria-label={`Open the ledger of ${s.name}`}
            title="Open ledger"
            className="-my-1 -mr-1 shrink-0 rounded-md p-1 text-brand-700 hover:bg-surface phone:-my-3 phone:-mr-3 phone:p-3"
          >
            <ExternalLink className="h-4 w-4" />
          </Link>
        )}
      </div>
      <div className="mt-1.5 flex items-center gap-2">
        {s.company ? (
          <Avatar name={s.name} src={logo} size="sm" color="var(--color-blueprint)" />
        ) : (
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-ink-100 text-text-2" aria-hidden>
            <UserRound className="h-4 w-4" />
          </span>
        )}
        <span className="min-w-0 flex-1">
          <span className="line-clamp-2 font-medium [overflow-wrap:anywhere]">{s.name}</span>
          {s.hint && <span className="block text-xs text-muted">{s.hint}</span>}
        </span>
      </div>
    </div>
  );
}
