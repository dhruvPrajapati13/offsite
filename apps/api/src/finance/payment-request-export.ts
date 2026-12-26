import ExcelJS from 'exceljs';
import { partyDisplayName, partyTypeLabel, PAYMENT_REQUEST_STATUS_LABELS, todayIso, type PartyType, type PaymentRequestStatus } from '@offsite/shared';
import { config } from '../config.js';

interface RequestRow {
  createdAt: Date;
  requestedByName: string;
  party: { name: string; type: PartyType; role: { name: string } | null } | null;
  otherParty: boolean;
  purpose: string;
  costCode: { code: string; name: string } | null;
  neededBy: string | null;
  status: PaymentRequestStatus;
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
    { header: 'Raised', key: 'raised', width: 14, style: date },
    { header: 'Raised by', key: 'by', width: 22 },
    { header: 'Party', key: 'party', width: 28 },
    { header: 'Party type', key: 'partyType', width: 18 },
    { header: 'Details', key: 'purpose', width: 40 },
    { header: 'Cost code', key: 'costCode', width: 22 },
    { header: 'Needed by', key: 'neededBy', width: 14, style: date },
    { header: 'Status', key: 'status', width: 18 },
    { header: 'Paid on', key: 'paidOn', width: 14, style: date },
    { header: 'Amount (₹)', key: 'amount', width: 16, style: { numFmt: '#,##,##0.00' } },
  ];
  ws.getRow(1).font = { bold: true };
  for (const r of rows) {
    ws.addRow({
      raised: dayOf(r.createdAt),
      by: r.requestedByName,
      party: partyDisplayName(r),
      partyType: r.party ? partyTypeLabel(r.party) : '',
      purpose: r.purpose,
      costCode: r.costCode ? `${r.costCode.code} ${r.costCode.name}` : '',
      neededBy: day(r.neededBy),
      status: r.status === 'pending' && r.waitingOn ? `Awaiting ${r.waitingOn}` : PAYMENT_REQUEST_STATUS_LABELS[r.status],
      paidOn: dayOf(r.paidAt),
      amount: r.amount,
    });
  }
  return Buffer.from(await wb.xlsx.writeBuffer());
}
