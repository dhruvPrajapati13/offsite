import ExcelJS from 'exceljs';

const MONEY = '#,##,##0.00';
const day = (iso: string | null) => (iso ? new Date(`${iso}T00:00:00Z`) : null);

interface Statement {
  account: { name: string; bankName: string | null; accountNumber: string | null };
  from: string | null;
  to: string | null;
  openingBalance: number;
  closingBalance: number;
  totalIn: number;
  totalOut: number;
  entries: { date: string | null; description: string; projectName: string | null; reference: string | null; moneyIn: number; moneyOut: number; balance: number }[];
}

/** One account's movements in a period, oldest first, between its opening and closing balances. */
export async function statementWorkbook(s: Statement) {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Offsite';
  const ws = wb.addWorksheet('Statement');
  ws.addRow([`${s.account.name}: statement`]).font = { bold: true, size: 14 };
  ws.addRow([[s.account.bankName, s.account.accountNumber, s.from || s.to ? `${s.from ?? 'Start'} to ${s.to ?? 'today'}` : 'All dates'].filter(Boolean).join(' · ')]);
  ws.addRow([]);
  ws.addRow(['Date', 'Details', 'Project', 'Reference', 'Money in (₹)', 'Money out (₹)', 'Balance (₹)']).font = { bold: true };
  ws.addRow([day(s.from), 'Opening balance', null, null, null, null, s.openingBalance]);
  for (const e of s.entries) ws.addRow([day(e.date), e.description, e.projectName, e.reference, e.moneyIn || null, e.moneyOut || null, e.balance]);
  ws.addRow([day(s.to), 'Closing balance', null, null, s.totalIn, s.totalOut, s.closingBalance]).font = { bold: true };
  [14, 44, 26, 18, 16, 16, 16].forEach((width, i) => (ws.getColumn(i + 1).width = width));
  ws.getColumn(1).numFmt = 'dd-mmm-yyyy';
  for (const c of [5, 6, 7]) ws.getColumn(c).numFmt = MONEY;
  return Buffer.from(await wb.xlsx.writeBuffer());
}
