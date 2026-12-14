import ExcelJS from 'exceljs';
import { PARTY_STATUS_LABELS, PARTY_TYPE_LABELS, STAFF_PAYMENT_TYPE_LABELS, TRANSACTION_TYPE_LABELS, type PartyStatus, type PartyType, type StaffPaymentType, type TransactionKind } from '@offsite/shared';

const MONEY = '#,##,##0.00';
const APPROVAL_LABELS: Record<string, string> = { approved: 'Approved', pending: 'Pending approval', rejected: 'Rejected' };

interface PartyRow {
  name: string;
  type: PartyType;
  phone: string | null;
  gstin: string | null;
  member: { name: string } | null;
  openingBalance: number;
  billed: number;
  paid: number;
  spent: number;
  balance: number;
  status: PartyStatus;
}

/** Every party with its balance (positive: they owe the company or hold an advance) and status. */
export async function partiesWorkbook(rows: PartyRow[]) {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Offsite';
  const ws = wb.addWorksheet('Parties');
  ws.columns = [
    { header: 'Party', key: 'name', width: 34 },
    { header: 'Type', key: 'type', width: 18 },
    { header: 'Phone', key: 'phone', width: 16 },
    { header: 'GSTIN', key: 'gstin', width: 18 },
    { header: 'Linked login', key: 'member', width: 22 },
    { header: 'Opening (₹)', key: 'opening', width: 14, style: { numFmt: MONEY } },
    { header: 'Billed (₹)', key: 'billed', width: 16, style: { numFmt: MONEY } },
    { header: 'Paid (₹)', key: 'paid', width: 16, style: { numFmt: MONEY } },
    { header: 'Spent from petty cash (₹)', key: 'spent', width: 16, style: { numFmt: MONEY } },
    { header: 'Balance (₹)', key: 'balance', width: 16, style: { numFmt: MONEY } },
    { header: 'Status', key: 'status', width: 18 },
  ];
  ws.getRow(1).font = { bold: true };
  for (const p of rows) {
    ws.addRow({
      name: p.name,
      type: PARTY_TYPE_LABELS[p.type],
      phone: p.phone,
      gstin: p.gstin,
      member: p.member?.name ?? null,
      opening: p.openingBalance,
      billed: p.billed,
      paid: p.paid,
      spent: p.spent,
      balance: Math.abs(p.balance),
      status: PARTY_STATUS_LABELS[p.status],
    });
  }
  ws.views = [{ state: 'frozen', ySplit: 1 }];
  return Buffer.from(await wb.xlsx.writeBuffer());
}

interface Ledger {
  party: { name: string; type: PartyType; openingBalance: number };
  balance: number;
  status: PartyStatus;
  staff: { pettyCash: number; salary: number } | null;
  entries: {
    date: string | null;
    type: string;
    title: string;
    project: { name: string } | null;
    reference: string | null;
    notes: string | null;
    total: number;
    approvalStatus: string;
    staffPaymentType: StaffPaymentType | null;
  }[];
}

/** One party's ledger, newest first, with its balance and (for staff and workers) petty cash and salary. */
export async function ledgerWorkbook(l: Ledger) {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Offsite';
  const ws = wb.addWorksheet('Ledger');
  ws.addRow([`${l.party.name} — ledger`]).font = { bold: true, size: 14 };
  ws.addRow([`${PARTY_TYPE_LABELS[l.party.type]} · ${PARTY_STATUS_LABELS[l.status]} ₹${Math.abs(l.balance).toLocaleString('en-IN')} · Opening ₹${l.party.openingBalance.toLocaleString('en-IN')}`]);
  if (l.staff) ws.addRow([`Petty cash balance ₹${l.staff.pettyCash.toLocaleString('en-IN')} · Salary balance ₹${l.staff.salary.toLocaleString('en-IN')}`]);
  ws.addRow([]);
  const header = ws.addRow(['Date', 'Entry', 'Type', 'Project', 'Reference', 'Notes', 'Amount (₹)', 'Status']);
  header.font = { bold: true };
  for (const e of l.entries) {
    ws.addRow([
      e.date ? new Date(`${e.date}T00:00:00Z`) : null,
      e.title,
      `${TRANSACTION_TYPE_LABELS[e.type as TransactionKind] ?? e.type}${e.staffPaymentType ? ` · ${STAFF_PAYMENT_TYPE_LABELS[e.staffPaymentType]}` : ''}`,
      e.project?.name ?? 'Office',
      e.reference,
      e.notes,
      e.total,
      APPROVAL_LABELS[e.approvalStatus] ?? e.approvalStatus,
    ]);
  }
  ws.getColumn(1).width = 12;
  ws.getColumn(1).numFmt = 'dd-mmm-yyyy';
  ws.getColumn(2).width = 34;
  ws.getColumn(3).width = 22;
  ws.getColumn(4).width = 24;
  ws.getColumn(5).width = 14;
  ws.getColumn(6).width = 34;
  ws.getColumn(7).width = 14;
  ws.getColumn(7).numFmt = MONEY;
  ws.getColumn(8).width = 16;
  return Buffer.from(await wb.xlsx.writeBuffer());
}
