import ExcelJS from 'exceljs';
import { partyDisplayName, partyTypeLabel, PAYMENT_MODE_LABELS } from '@offsite/shared';
import type { PrismaService } from '../prisma/prisma.service.js';
import { num } from '../common/assert.js';
import { entryLabel, LABEL_ITEMS } from '../common/money.js';
import type { Prisma } from '../generated/prisma/client.js';

const APPROVAL_LABELS = { approved: 'Approved', pending: 'Pending approval', rejected: 'Rejected' } as const;

/** Excel sheet of transactions in a flat, Tally-friendly layout (one row per entry). */
export async function transactionsWorkbook(prisma: PrismaService, companyId: string, where: Prisma.TransactionWhereInput) {
  const rows = await prisma.transaction.findMany({
    where,
    include: { party: { select: { name: true, type: true, role: { select: { name: true } } } }, chargedTo: { select: { name: true } }, items: LABEL_ITEMS, project: { select: { name: true } }, account: { select: { name: true } } },
    orderBy: [{ date: 'asc' }, { createdAt: 'asc' }],
  });
  const costCodes = new Map((await prisma.costCode.findMany({ where: { companyId } })).map((c) => [c.id, `${c.code} ${c.name}`]));
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Transactions');
  ws.columns = [
    { header: 'Date', key: 'date', width: 12 },
    { header: 'Type', key: 'type', width: 16 },
    { header: 'Payment no.', key: 'number', width: 14 },
    { header: 'Project', key: 'project', width: 26 },
    { header: 'Party', key: 'party', width: 28 },
    { header: 'Party type', key: 'partyType', width: 18 },
    { header: 'Paid by', key: 'paidBy', width: 24 },
    { header: 'Cost code', key: 'costCode', width: 22 },
    { header: 'Account', key: 'account', width: 18 },
    { header: 'Reference', key: 'reference', width: 14 },
    { header: 'Mode', key: 'mode', width: 14 },
    { header: 'Due date', key: 'dueDate', width: 12 },
    { header: 'Cheque date', key: 'chequeDate', width: 12 },
    { header: 'Subtotal (₹)', key: 'subtotal', width: 16 },
    { header: 'GST %', key: 'gstRate', width: 8 },
    { header: 'CGST (₹)', key: 'cgst', width: 14 },
    { header: 'SGST (₹)', key: 'sgst', width: 14 },
    { header: 'IGST (₹)', key: 'igst', width: 14 },
    { header: 'Total (₹)', key: 'total', width: 16 },
    { header: 'Status', key: 'status', width: 16 },
    { header: 'Notes', key: 'notes', width: 30 },
  ];
  ws.getRow(1).font = { bold: true };
  for (const t of rows) {
    ws.addRow({
      date: t.date,
      type: entryLabel(t),
      number: t.number,
      project: t.project?.name ?? 'Company (office)',
      party: partyDisplayName(t),
      partyType: t.party ? partyTypeLabel(t.party) : '',
      // Petty cash, or the payer of a party to party payment. Blank: the company.
      paidBy: t.chargedTo?.name ?? '',
      costCode: t.costCodeId ? costCodes.get(t.costCodeId) : '',
      account: t.account?.name,
      reference: t.reference,
      mode: t.paymentMode ? PAYMENT_MODE_LABELS[t.paymentMode as keyof typeof PAYMENT_MODE_LABELS] : '',
      dueDate: t.dueDate,
      chequeDate: t.chequeDate,
      subtotal: num(t.subtotal),
      gstRate: num(t.gstRate),
      cgst: num(t.cgst),
      sgst: num(t.sgst),
      igst: num(t.igst),
      total: num(t.total),
      status: APPROVAL_LABELS[t.approvalStatus],
      notes: t.notes,
    });
  }
  for (const k of ['subtotal', 'cgst', 'sgst', 'igst', 'total']) ws.getColumn(k).numFmt = '#,##,##0.00';
  for (const k of ['date', 'dueDate', 'chequeDate']) ws.getColumn(k).numFmt = 'dd mmm yyyy';
  return Buffer.from(await wb.xlsx.writeBuffer());
}
