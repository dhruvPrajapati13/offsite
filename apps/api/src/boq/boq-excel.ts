import { BadRequestException } from '@nestjs/common';
import ExcelJS from 'exceljs';
import { BOQ_IMPORT_COLUMNS, boqImportSchema, computeBoqItem, round2, type BoqImportPreview, type BoqImportRow } from '@offsite/shared';
import type { LoadedBoq } from './boq.service.js';

const FIELDS = ['section', 'code', 'name', 'description', 'unit', 'nos', 'length', 'width', 'height', 'quantity', 'unitCost', 'markupPct', 'saleRate', 'gstRate', 'hsn', 'costCodeId'] as const;
const WIDTHS = [20, 10, 36, 40, 8, 8, 9, 9, 9, 11, 12, 10, 12, 8, 11, 14];
const MAX_ROWS = 2000;
const rowSchema = boqImportSchema.shape.rows.element;

function sheet(name: string) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(name);
  ws.columns = BOQ_IMPORT_COLUMNS.map((header, i) => ({ header, key: FIELDS[i], width: WIDTHS[i] }));
  ws.getRow(1).font = { bold: true };
  ws.views = [{ state: 'frozen', ySplit: 1 }];
  return { wb, ws };
}
const bytes = async (wb: ExcelJS.Workbook) => Buffer.from(await wb.xlsx.writeBuffer());

/** The sheet to fill in, with an example and what each column takes. */
export async function boqTemplate(costCodes: { code: string; name: string }[]) {
  const { wb, ws } = sheet('BOQ');
  ws.addRow({ section: 'Civil work', code: 'C1', name: 'Brickwork in cement mortar 1:6', unit: 'cum', nos: 2, length: 10, width: 0.23, height: 3, unitCost: 5200, markupPct: 20, gstRate: 18, hsn: '9954', costCodeId: costCodes[0]?.code });
  const help = wb.addWorksheet('How to fill');
  help.getColumn(1).width = 100;
  for (const line of [
    'Replace the example row in the BOQ sheet with your items, one per row. Item and Unit are needed; the rest can stay empty.',
    'Quantity: type it, or fill any of Nos, Length, Width and Height and the quantity is their product.',
    'Sale rate: type it, or leave it empty to get unit cost + markup %.',
    'GST %: 0, 5, 12, 18, 28 or 40.',
    `Cost code: the code only, one of ${costCodes.map((c) => `${c.code} (${c.name})`).join(', ') || 'the codes in Settings'}.`,
  ]) help.addRow([line]);
  return bytes(wb);
}

export async function boqWorkbook(boq: LoadedBoq, costCodes: Map<string, string>) {
  const { wb, ws } = sheet('BOQ');
  const extra = ['Amount', 'Done qty', 'Billed qty'];
  extra.forEach((h, i) => {
    const col = ws.getColumn(FIELDS.length + 1 + i);
    col.header = h;
    col.width = 14;
  });
  ws.getRow(1).font = { bold: true };
  const sections = new Map(boq.row.sections.map((s) => [s.id, s.name]));
  for (const i of [...boq.items].sort((a, b) => order(boq, a.sectionId) - order(boq, b.sectionId))) {
    const row = ws.addRow({ ...i, section: i.sectionId ? sections.get(i.sectionId) : null, costCodeId: i.costCodeId ? costCodes.get(i.costCodeId) : null });
    [i.amount, i.doneQty, i.billedQty].forEach((v, k) => (row.getCell(FIELDS.length + 1 + k).value = v));
  }
  const total = ws.addRow({ name: 'Total before GST' });
  total.getCell(FIELDS.length + 1).value = boq.totals.value;
  total.font = { bold: true };
  return bytes(wb);
}
const order = (boq: LoadedBoq, id: string | null) => (id ? boq.row.sections.findIndex((s) => s.id === id) : 1e9);

/** A cell as plain text or number: formulas give their result, rich text its words. */
function plain(v: ExcelJS.CellValue): string | number | null {
  if (v === null || v === undefined) return null;
  if (typeof v === 'number' || typeof v === 'string') return v;
  if (typeof v === 'boolean') return String(v);
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if ('richText' in v) return v.richText.map((r) => r.text).join('');
  if ('result' in v) return plain(v.result as ExcelJS.CellValue);
  if ('text' in v) return String(v.text);
  return null;
}

/** Reads a filled-in sheet, saying what is wrong with each row. Nothing is saved. */
export async function readBoqSheet(file: Buffer, costCodes: Map<string, string>): Promise<BoqImportPreview> {
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(file as unknown as ArrayBuffer);
  } catch {
    throw new BadRequestException('This isn’t an Excel (.xlsx) file');
  }
  const ws = wb.getWorksheet('BOQ') ?? wb.worksheets[0];
  if (!ws) throw new BadRequestException('The file has no sheet');
  const columns = new Map<number, (typeof FIELDS)[number]>();
  ws.getRow(1).eachCell((cell, col) => {
    const i = BOQ_IMPORT_COLUMNS.findIndex((h) => h.toLowerCase() === String(plain(cell.value) ?? '').trim().toLowerCase());
    if (i >= 0) columns.set(col, FIELDS[i]);
  });
  const known = new Set(columns.values());
  if (!known.has('name') || !known.has('unit')) throw new BadRequestException('The first row must have the template’s headings, with at least Item and Unit');

  const rows: BoqImportPreview['rows'] = [];
  ws.eachRow((row, number) => {
    if (number === 1) return;
    const raw: Record<string, string | number | null> = {};
    for (const [col, field] of columns) raw[field] = plain(row.getCell(col).value);
    if (Object.values(raw).every((v) => v === null || String(v).trim() === '')) return;
    if (rows.length >= MAX_ROWS) throw new BadRequestException(`A file can hold at most ${MAX_ROWS} items`);
    const text = (f: string) => (raw[f] === null || raw[f] === undefined ? null : String(raw[f]).trim() || null);
    const errors: string[] = [];
    const code = text('costCodeId');
    const costCodeId = code ? costCodes.get(code.toLowerCase()) ?? null : null;
    if (code && !costCodeId) errors.push(`Cost code: ${code} isn’t in Settings`);
    const data: BoqImportRow = {
      section: text('section'), code: text('code'), name: text('name') ?? '', description: text('description'), unit: text('unit') ?? '', hsn: text('hsn'), costCodeId,
      nos: raw.nos, length: raw.length, width: raw.width, height: raw.height, quantity: raw.quantity, unitCost: raw.unitCost, markupPct: raw.markupPct, saleRate: raw.saleRate, gstRate: raw.gstRate ?? 0,
    };
    const checked = rowSchema.safeParse(data);
    if (!checked.success) for (const i of checked.error.issues) errors.push(`${BOQ_IMPORT_COLUMNS[FIELDS.indexOf(i.path[0] as (typeof FIELDS)[number])] ?? 'Row'}: ${i.message}`);
    rows.push({ row: number, errors, data, amount: checked.success ? computeBoqItem(checked.data).amount : 0 });
  });
  if (!rows.length) throw new BadRequestException('The sheet has no items');
  return { rows, total: round2(rows.reduce((s, r) => s + r.amount, 0)), errorCount: rows.filter((r) => r.errors.length).length };
}
