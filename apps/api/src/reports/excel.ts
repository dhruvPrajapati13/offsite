import ExcelJS from 'exceljs';
import type { ReportResult } from '@offsite/shared';

const MONEY = '#,##,##0.00';

/** One-sheet workbook: title, company, filters, header, rows and a bold totals row. */
export async function reportWorkbook(r: ReportResult) {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Offsite';
  const ws = wb.addWorksheet(r.title.slice(0, 31).replace(/[\\/?*[\]:]/g, '-'));
  const width = Math.max(r.columns.length, 1);

  const title = ws.addRow([r.title]);
  title.font = { bold: true, size: 14 };
  ws.addRow([r.companyName]).font = { bold: true };
  ws.addRow([r.filterSummary]);
  ws.addRow([`Generated ${new Date(r.generatedAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}`]).font = { color: { argb: 'FF666666' } };
  for (let i = 1; i <= 4; i++) ws.mergeCells(i, 1, i, width);
  ws.addRow([]);

  const header = ws.addRow(r.columns.map((c) => c.label));
  header.font = { bold: true };
  header.eachCell((cell) => {
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } };
    cell.border = { bottom: { style: 'thin', color: { argb: 'FFCBD5E1' } } };
  });

  const cellValue = (type: string, v: unknown) => {
    if (v === null || v === undefined || v === '') return null;
    if (type === 'date' && typeof v === 'string') return new Date(`${v}T00:00:00Z`);
    return v;
  };
  for (const row of r.rows) ws.addRow(r.columns.map((c) => cellValue(c.type, row[c.key])));
  if (r.totals) {
    const labelled = r.columns.some((c) => c.type === 'text' && typeof r.totals![c.key] === 'string');
    const t = ws.addRow(r.columns.map((c, i) => (i === 0 && !labelled ? 'Total' : cellValue(c.type, r.totals![c.key]))));
    t.font = { bold: true };
    t.eachCell((cell) => (cell.border = { top: { style: 'thin', color: { argb: 'FF94A3B8' } } }));
  }

  r.columns.forEach((c, i) => {
    const col = ws.getColumn(i + 1);
    if (c.type === 'money') col.numFmt = MONEY;
    if (c.type === 'number') col.numFmt = '#,##0.##';
    if (c.type === 'percent') col.numFmt = '0.0"%"';
    if (c.type === 'date') col.numFmt = 'dd mmm yyyy';
    const longest = Math.max(c.label.length, ...r.rows.slice(0, 200).map((row) => String(row[c.key] ?? '').length));
    col.width = Math.min(Math.max(c.type === 'money' ? 14 : c.type === 'date' ? 12 : 6, longest + 2), 48);
  });
  ws.views = [{ state: 'frozen', ySplit: 6 }];

  if (r.notes.length) {
    ws.addRow([]);
    for (const n of r.notes) ws.addRow([n]).font = { italic: true, color: { argb: 'FF666666' } };
  }
  return Buffer.from(await wb.xlsx.writeBuffer());
}
