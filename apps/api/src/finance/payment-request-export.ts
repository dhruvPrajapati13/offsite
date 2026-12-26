import ExcelJS from 'exceljs';
import { partyDisplayName, partyTypeLabel, PAYMENT_MODE_LABELS, PAYMENT_REQUEST_KIND_LABELS, REQUEST_APPROVAL_LABELS, REQUEST_SETTLEMENT_LABELS, todayIso, type PartyType, type PaymentRequestKind } from '@offsite/shared';
import { config } from '../config.js';

interface RequestRow {
  number: string;
  kind: PaymentRequestKind;
  source: { label: string } | null;
  paymentMode: string | null;
  createdAt: Date;
  requestedByName: string;
  party: { name: string; type: PartyType; role: { name: string } | null } | null;
  otherParty: boolean;
  purpose: string;
  costCode: { code: string; name: string } | null;
  neededBy: string | null;
  approval: keyof typeof REQUEST_APPROVAL_LABELS;
  settlement: keyof typeof REQUEST_SETTLEMENT_LABELS;
  waitingOn: string | null;
  paidAt: Date | null;
  amount: number;
}

const day = (iso: string | null) => (iso ? new Date(`${iso}T00:00:00Z`) : null);
/** The calendar day of a moment, in the company's time zone. */
const dayOf = (at: Date | null) => day(at && todayIso(config.timeZone, at));

/** One row per payment request, in the order they are listed. */
export async function paymentRequestsWorkbook(rows: RequestRow[]) {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Offsite';
  const ws = wb.addWorksheet('Payment requests');
  const date = { numFmt: 'dd-mmm-yyyy' };
  ws.columns = [
    { header: 'Request no.', key: 'number', width: 12 },
    { header: 'Raised', key: 'raised', width: 14, style: date },
    { header: 'Raised by', key: 'by', width: 22 },
    { header: 'Party', key: 'party', width: 28 },
    { header: 'Party type', key: 'partyType', width: 18 },
    { header: 'For', key: 'kind', width: 28 },
    { header: 'Against', key: 'source', width: 22 },
    { header: 'Details', key: 'purpose', width: 40 },
    { header: 'Cost code', key: 'costCode', width: 22 },
    { header: 'Due date', key: 'neededBy', width: 14, style: date },
    { header: 'Method', key: 'mode', width: 14 },
    { header: 'Approval', key: 'approval', width: 18 },
    { header: 'Payment', key: 'settlement', width: 12 },
    { header: 'Paid on', key: 'paidOn', width: 14, style: date },
    { header: 'Amount (₹)', key: 'amount', width: 16, style: { numFmt: '#,##,##0.00' } },
  ];
  ws.getRow(1).font = { bold: true };
  for (const r of rows) {
    ws.addRow({
      number: r.number,
      raised: dayOf(r.createdAt),
      by: r.requestedByName,
      party: partyDisplayName(r),
      partyType: r.party ? partyTypeLabel(r.party) : '',
      kind: PAYMENT_REQUEST_KIND_LABELS[r.kind],
      source: r.source?.label ?? '',
      purpose: r.purpose,
      costCode: r.costCode ? `${r.costCode.code} ${r.costCode.name}` : '',
      neededBy: day(r.neededBy),
      mode: r.paymentMode ? PAYMENT_MODE_LABELS[r.paymentMode as keyof typeof PAYMENT_MODE_LABELS] : '',
      approval: r.approval === 'pending' && r.waitingOn ? `Awaiting ${r.waitingOn}` : REQUEST_APPROVAL_LABELS[r.approval],
      settlement: REQUEST_SETTLEMENT_LABELS[r.settlement],
      paidOn: dayOf(r.paidAt),
      amount: r.amount,
    });
  }
  return Buffer.from(await wb.xlsx.writeBuffer());
}
