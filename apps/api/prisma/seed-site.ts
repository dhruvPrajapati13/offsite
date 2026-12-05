/**
 * Milestone 2 demo data: parties, transactions, tasks, to-dos, labour attendance and drawings
 * on the first two demo projects. Runs once per company (skipped if it already has parties).
 */
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { computeTransactionTotals, wageFor, type AttendanceStatus, type TransactionType } from '@offsite/shared';
import type { PrismaClient } from '../src/generated/prisma/client.js';

const DAY = 86_400_000;
/** Date-only value n days from today (UTC midnight, as stored in @db.Date columns). */
function day(n: number) {
  const now = new Date();
  return new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) + n * DAY);
}

/** A one-page PDF with a title and a simple floor outline, so drawings have something to show. */
function samplePdf(title: string) {
  const content = [
    'BT /F1 22 Tf 60 780 Td (' + title + ') Tj ET',
    'BT /F1 10 Tf 60 760 Td (Offsite demo drawing - not for construction) Tj ET',
    '2 w 80 200 m 520 200 l 520 640 l 80 640 l h S',
    '1 w 80 420 m 300 420 l S 300 200 m 300 640 l S 300 520 m 520 520 l S',
    'BT /F1 12 Tf 150 300 Td (Living) Tj ET BT /F1 12 Tf 380 340 Td (Kitchen) Tj ET',
    'BT /F1 12 Tf 150 530 Td (Bedroom 1) Tj ET BT /F1 12 Tf 380 580 Td (Bedroom 2) Tj ET',
  ].join('\n');
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${Buffer.byteLength(content)} >>\nstream\n${content}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let out = '%PDF-1.4\n';
  const offsets: number[] = [];
  objects.forEach((o, i) => {
    offsets.push(Buffer.byteLength(out));
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = Buffer.byteLength(out);
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  out += offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('');
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out);
}

export async function seedSiteData(prisma: PrismaClient, companyId: string) {
  if (await prisma.party.count({ where: { companyId } })) return false;

  const projects = await prisma.project.findMany({ where: { companyId }, orderBy: { createdAt: 'asc' }, take: 2 });
  if (projects.length < 2) return false;
  const [gvr, sct] = projects;
  const admin = await prisma.companyMember.findFirstOrThrow({ where: { companyId, role: { key: 'admin' } }, include: { user: true } });
  const byEmail = async (email: string) => prisma.companyMember.findFirstOrThrow({ where: { companyId, user: { email } }, include: { user: true } });
  const pm = await byEmail('pm@offsite.test');
  const site = await byEmail('site@offsite.test');
  const costCodes = Object.fromEntries((await prisma.costCode.findMany({ where: { companyId } })).map((c) => [c.code, c.id]));

  // ---------- Parties ----------
  const party = (type: 'client' | 'vendor' | 'subcontractor' | 'labour_contractor', name: string, extra: object = {}) =>
    prisma.party.create({ data: { companyId, type, name, createdById: admin.userId, ...extra } });
  const gvClient = await party('client', 'Green Valley Developers', { phone: '+91 98260 11223', gstin: '23AAGCG1234K1Z2', address: 'AB Road, Indore' });
  const skyClient = await party('client', 'Skyline Realty', { phone: '+91 98930 44556', gstin: '23AAKCS5678L1Z9' });
  const cement = await party('vendor', 'Shree Cement Traders', { phone: '+91 94250 77881', gstin: '23ABCPS4321M1Z4', address: 'Loha Mandi, Indore' });
  const steel = await party('vendor', 'Malwa Steel & Hardware', { phone: '+91 94251 22334', gstin: '23AADFM8765N1Z1' });
  const sand = await party('vendor', 'Narmada Sand Suppliers', { phone: '+91 99770 55667' });
  const elec = await party('subcontractor', 'Sai Electricals', { phone: '+91 98272 99001', gstin: '23AEXPS2468P1Z6' });
  const mahesh = await party('labour_contractor', 'Mahesh Labour Supply', { phone: '+91 97520 33445' });
  const ramesh = await party('labour_contractor', 'Ramesh Construction Labour', { phone: '+91 97521 66778' });
  for (const [projectId, ids] of [
    [gvr.id, [gvClient.id, cement.id, steel.id, sand.id, elec.id, mahesh.id, ramesh.id]],
    [sct.id, [skyClient.id, cement.id, steel.id, mahesh.id]],
  ] as const) {
    await prisma.projectParty.createMany({ data: ids.map((partyId) => ({ projectId, partyId })) });
  }

  // ---------- Transactions ----------
  type Tx = {
    projectId: string;
    type: TransactionType;
    date: Date;
    partyId?: string;
    costCode?: string;
    paymentMode?: string;
    reference?: string;
    notes?: string;
    amount?: number;
    gstRate?: number;
    items?: { description: string; quantity: number; unit?: string; rate: number }[];
    by?: string;
  };
  const txs: Tx[] = [
    { projectId: gvr.id, type: 'payment_in', date: day(-58), partyId: gvClient.id, amount: 2500000, paymentMode: 'bank_transfer', reference: 'NEFT 4471', notes: 'Mobilisation advance' },
    { projectId: gvr.id, type: 'purchase', date: day(-50), partyId: cement.id, costCode: 'CC-01', reference: 'SCT/1182', gstRate: 28, items: [{ description: 'OPC cement 53 grade', quantity: 800, unit: 'bags', rate: 365 }] },
    { projectId: gvr.id, type: 'purchase', date: day(-44), partyId: steel.id, costCode: 'CC-02', reference: 'MSH/0921', gstRate: 18, items: [{ description: 'TMT bars Fe550 12 mm', quantity: 9.5, unit: 'tonne', rate: 56500 }, { description: 'TMT bars Fe550 8 mm', quantity: 4.2, unit: 'tonne', rate: 57800 }, { description: 'Binding wire', quantity: 120, unit: 'kg', rate: 78 }] },
    { projectId: gvr.id, type: 'purchase', date: day(-40), partyId: sand.id, costCode: 'CC-01', gstRate: 5, items: [{ description: 'River sand', quantity: 60, unit: 'cum', rate: 1850 }, { description: '20 mm aggregate', quantity: 45, unit: 'cum', rate: 1450 }] },
    { projectId: gvr.id, type: 'payment_out', date: day(-38), partyId: cement.id, amount: 250000, paymentMode: 'bank_transfer', reference: 'NEFT 4502' },
    { projectId: gvr.id, type: 'payment_out', date: day(-30), partyId: steel.id, amount: 600000, paymentMode: 'cheque', reference: 'CHQ 000231' },
    { projectId: gvr.id, type: 'sales_invoice', date: day(-28), partyId: gvClient.id, reference: 'RA-01', gstRate: 18, items: [{ description: 'RA bill 1: excavation, PCC and footings', quantity: 1, rate: 1850000 }] },
    { projectId: gvr.id, type: 'payment_in', date: day(-15), partyId: gvClient.id, amount: 1500000, paymentMode: 'bank_transfer', reference: 'RTGS 9930', notes: 'Against RA-01' },
    { projectId: gvr.id, type: 'purchase', date: day(-13), partyId: mahesh.id, costCode: 'CC-06', reference: 'MLS/14', items: [{ description: 'Labour wages, first fortnight', quantity: 1, rate: 145000 }] },
    { projectId: gvr.id, type: 'payment_out', date: day(-12), partyId: mahesh.id, amount: 145000, paymentMode: 'bank_transfer', notes: 'Labour wages, first fortnight' },
    { projectId: gvr.id, type: 'payment_out', date: day(-9), partyId: sand.id, amount: 120000, paymentMode: 'upi' },
    { projectId: gvr.id, type: 'expense', date: day(-6), costCode: 'CC-07', amount: 8400, paymentMode: 'cash', notes: 'Site office stationery and water cans', by: site.userId },
    { projectId: gvr.id, type: 'expense', date: day(-4), costCode: 'CC-08', amount: 12500, gstRate: 5, paymentMode: 'upi', notes: 'JCB hire, half day', by: site.userId },
    { projectId: gvr.id, type: 'expense', date: day(-2), partyId: elec.id, costCode: 'CC-03', amount: 18000, gstRate: 18, paymentMode: 'bank_transfer', notes: 'Temporary site power connection' },
    { projectId: sct.id, type: 'payment_in', date: day(-35), partyId: skyClient.id, amount: 5000000, paymentMode: 'bank_transfer', reference: 'RTGS 1102', notes: 'Advance' },
    { projectId: sct.id, type: 'purchase', date: day(-20), partyId: cement.id, costCode: 'CC-01', gstRate: 28, items: [{ description: 'PPC cement', quantity: 1200, unit: 'bags', rate: 345 }] },
    { projectId: sct.id, type: 'payment_out', date: day(-10), partyId: cement.id, amount: 300000, paymentMode: 'bank_transfer' },
  ];
  for (const t of txs) {
    const totals = computeTransactionTotals({ type: t.type, amount: t.amount, gstRate: t.gstRate ?? 0, items: t.items });
    await prisma.transaction.create({
      data: {
        companyId,
        projectId: t.projectId,
        type: t.type,
        date: t.date,
        partyId: t.partyId ?? null,
        costCodeId: t.costCode ? costCodes[t.costCode] : null,
        paymentMode: t.paymentMode ?? null,
        reference: t.reference ?? null,
        notes: t.notes ?? null,
        gstRate: t.gstRate ?? 0,
        subtotal: totals.subtotal,
        cgst: totals.cgst,
        sgst: totals.sgst,
        total: totals.total,
        createdById: t.by ?? admin.userId,
        items: { create: (t.items ?? []).map((i, idx) => ({ ...i, unit: i.unit ?? null, amount: totals.items[idx].amount, sort: idx })) },
      },
    });
  }

  // ---------- Tasks (Green Valley) ----------
  let sort = 0;
  const task = async (data: { name: string; parentId?: string; start: number; end: number; unit?: string; planned?: number; done?: number; assigneeId?: string; dependsOnId?: string }) =>
    prisma.task.create({
      data: {
        companyId,
        projectId: gvr.id,
        name: data.name,
        parentId: data.parentId ?? null,
        startDate: day(data.start),
        endDate: day(data.end),
        unit: data.unit ?? '%',
        plannedQty: data.planned ?? 100,
        doneQty: data.done ?? 0,
        assigneeId: data.assigneeId ?? null,
        dependsOnId: data.dependsOnId ?? null,
        sort: sort++,
        createdById: pm.userId,
      },
    });
  const sub = await task({ name: 'Substructure', start: -60, end: -10 });
  const exc = await task({ name: 'Excavation', parentId: sub.id, start: -60, end: -48, unit: 'cum', planned: 1800, done: 1800, assigneeId: site.id });
  const pcc = await task({ name: 'PCC below footings', parentId: sub.id, start: -47, end: -42, unit: 'cum', planned: 65, done: 65, assigneeId: site.id, dependsOnId: exc.id });
  const ftg = await task({ name: 'Footings and plinth beams', parentId: sub.id, start: -41, end: -10, unit: 'cum', planned: 240, done: 210, assigneeId: site.id, dependsOnId: pcc.id });
  const sup = await task({ name: 'Superstructure, ground floor', start: -9, end: 45 });
  const col = await task({ name: 'GF columns', parentId: sup.id, start: -9, end: 6, unit: 'nos', planned: 48, done: 18, assigneeId: site.id, dependsOnId: ftg.id });
  await task({ name: 'First floor slab', parentId: sup.id, start: 7, end: 27, unit: 'sqm', planned: 1250, assigneeId: pm.id, dependsOnId: col.id });
  await task({ name: 'GF brickwork', parentId: sup.id, start: 20, end: 45, unit: 'cum', planned: 310, assigneeId: site.id });
  await task({ name: 'Temporary site electrification', start: -20, end: -5, planned: 100, done: 70, assigneeId: pm.id });

  const progress = [
    { taskId: exc.id, date: day(-55), quantity: 900, note: 'Machine excavation, blocks A and B' },
    { taskId: exc.id, date: day(-49), quantity: 900, note: 'Excavation complete, levels checked' },
    { taskId: pcc.id, date: day(-43), quantity: 65, note: 'PCC 1:4:8 poured' },
    { taskId: ftg.id, date: day(-30), quantity: 120, note: 'Footings F1–F24 cast' },
    { taskId: ftg.id, date: day(-14), quantity: 90, note: 'Plinth beams, grid 1–6' },
    { taskId: col.id, date: day(-3), quantity: 10, note: 'Columns C1–C10 up to lintel' },
    { taskId: col.id, date: day(-1), quantity: 8, note: 'C11–C18 cast, curing in progress' },
  ];
  for (const p of progress) await prisma.taskProgress.create({ data: { ...p, createdById: site.userId } });

  // Same rule as the API: duration-weighted average of leaf tasks.
  const all = await prisma.task.findMany({ where: { projectId: gvr.id } });
  const parents = new Set(all.map((t) => t.parentId).filter(Boolean));
  const leaves = all.filter((t) => !parents.has(t.id));
  const dur = (t: (typeof all)[number]) => Math.max(1, Math.round((t.endDate.getTime() - t.startDate.getTime()) / DAY) + 1);
  const w = leaves.reduce((s, t) => s + dur(t), 0);
  const done = leaves.reduce((s, t) => s + dur(t) * Math.min(1, Number(t.doneQty) / Number(t.plannedQty)), 0);
  await prisma.project.update({ where: { id: gvr.id }, data: { progress: Math.round((done / w) * 10000) / 100 } });

  // ---------- To-dos ----------
  const todos = [
    { projectId: gvr.id, title: 'Get cube test results for footing concrete', assigneeId: site.id, dueDate: day(-2), priority: 'high' as const },
    { projectId: gvr.id, title: 'Order 12 mm TMT for first floor slab', assigneeId: pm.id, dueDate: day(3), priority: 'high' as const },
    { projectId: gvr.id, title: 'Fix waterproofing at lift pit', description: 'Seepage seen after last night’s rain. Check the membrane joints.', assigneeId: site.id, dueDate: day(5), priority: 'medium' as const },
    { projectId: gvr.id, title: 'Share revised column schedule with contractor', assigneeId: pm.id, priority: 'low' as const, done: true },
    { projectId: sct.id, title: 'Soil test report from consultant', assigneeId: site.id, dueDate: day(7), priority: 'medium' as const },
  ];
  for (const t of todos) {
    const { done: isDone, ...data } = t;
    const todo = await prisma.todo.create({
      data: {
        companyId,
        ...data,
        status: isDone ? 'done' : 'open',
        completedAt: isDone ? day(-1) : null,
        completedById: isDone ? pm.userId : null,
        createdById: pm.userId,
      },
    });
    if (t.priority === 'high' && t.assigneeId === site.id) {
      await prisma.todoComment.create({ data: { todoId: todo.id, authorId: site.userId, body: 'Samples sent to the lab on Monday; report expected tomorrow.' } });
    }
  }

  // ---------- Workers and attendance (Green Valley, last 10 days) ----------
  const crew: { name: string; trade: string; wage: number; ot: number; partyId: string }[] = [
    { name: 'Ram Singh', trade: 'Mason', wage: 900, ot: 120, partyId: mahesh.id },
    { name: 'Suresh Yadav', trade: 'Mason', wage: 900, ot: 120, partyId: mahesh.id },
    { name: 'Shyam Lal', trade: 'Helper', wage: 600, ot: 80, partyId: mahesh.id },
    { name: 'Raju Patel', trade: 'Helper', wage: 600, ot: 80, partyId: mahesh.id },
    { name: 'Geeta Bai', trade: 'Helper', wage: 550, ot: 70, partyId: mahesh.id },
    { name: 'Manoj Kushwaha', trade: 'Bar bender', wage: 850, ot: 110, partyId: ramesh.id },
    { name: 'Dinesh Verma', trade: 'Carpenter', wage: 950, ot: 125, partyId: ramesh.id },
    { name: 'Arjun Meena', trade: 'Helper', wage: 600, ot: 80, partyId: ramesh.id },
  ];
  const workers = [];
  for (const c of crew) {
    workers.push(
      await prisma.worker.create({
        data: { companyId, partyId: c.partyId, name: c.name, trade: c.trade, dailyWage: c.wage, overtimeRate: c.ot, projects: { create: { projectId: gvr.id } } },
      }),
    );
  }
  for (let n = -10; n <= -1; n++) {
    const date = day(n);
    if (date.getUTCDay() === 0) continue; // Sunday off
    for (const [i, wkr] of workers.entries()) {
      // A deterministic, realistic mix: mostly present, the odd half day or absence, some overtime.
      const roll = (i * 7 + n * 13 + 100) % 10;
      const status: AttendanceStatus = roll === 0 ? 'absent' : roll === 1 ? 'half_day' : 'present';
      const ot = status === 'present' && roll >= 8 ? 2 : 0;
      await prisma.attendance.create({
        data: {
          companyId,
          projectId: gvr.id,
          workerId: wkr.id,
          date,
          status,
          overtimeHours: ot,
          wage: wageFor(status, Number(wkr.dailyWage), ot, Number(wkr.overtimeRate)),
          markedById: site.userId,
        },
      });
    }
  }

  // ---------- Drawings (Green Valley) ----------
  const root = resolve(process.env.UPLOAD_DIR ?? './uploads');
  const drawingFile = async (name: string) => {
    const id = randomUUID();
    const storageKey = `${companyId}/${id}.pdf`;
    const bytes = samplePdf(name.replace(/\.pdf$/, ''));
    const path = join(root, storageKey);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, bytes);
    await prisma.fileObject.create({
      data: { id, companyId, projectId: gvr.id, originalName: name, storageKey, mimeType: 'application/pdf', sizeBytes: bytes.length, purpose: 'drawing', createdById: pm.userId },
    });
    return id;
  };
  const gf = await prisma.drawing.create({ data: { companyId, projectId: gvr.id, name: 'Ground floor plan', category: 'architectural', createdById: pm.userId } });
  const v1 = await prisma.drawingVersion.create({
    data: { drawingId: gf.id, version: 1, fileId: await drawingFile('Ground floor plan R0.pdf'), status: 'rejected', reviewedById: admin.userId, reviewedAt: day(-20), reviewNote: 'Staircase clashes with the lift core.', createdById: pm.userId, createdAt: day(-25) },
  });
  await prisma.drawingComment.create({ data: { versionId: v1.id, authorId: admin.userId, body: 'Move the staircase 600 mm east.', resolved: true } });
  await prisma.drawingVersion.create({
    data: { drawingId: gf.id, version: 2, fileId: await drawingFile('Ground floor plan R1.pdf'), notes: 'Staircase moved 600 mm east', status: 'approved', reviewedById: admin.userId, reviewedAt: day(-12), reviewNote: 'Good for construction.', createdById: pm.userId, createdAt: day(-14) },
  });
  const ftgDwg = await prisma.drawing.create({ data: { companyId, projectId: gvr.id, name: 'Footing layout and details', category: 'structural', createdById: pm.userId } });
  await prisma.drawingVersion.create({ data: { drawingId: ftgDwg.id, version: 1, fileId: await drawingFile('Footing layout.pdf'), status: 'approved', reviewedById: admin.userId, reviewedAt: day(-45), createdById: pm.userId, createdAt: day(-50) } });
  const ff = await prisma.drawing.create({ data: { companyId, projectId: gvr.id, name: 'First floor slab reinforcement', category: 'structural', createdById: pm.userId } });
  const ffv = await prisma.drawingVersion.create({ data: { drawingId: ff.id, version: 1, fileId: await drawingFile('FF slab reinforcement.pdf'), notes: 'For review before ordering steel', createdById: pm.userId } });
  await prisma.drawingComment.create({ data: { versionId: ffv.id, authorId: site.userId, body: 'Bar spacing at the cantilever looks tight; please confirm.' } });
  await prisma.drawing.create({
    data: {
      companyId,
      projectId: gvr.id,
      name: 'Electrical layout, ground floor',
      category: 'mep',
      createdById: pm.userId,
      versions: { create: { version: 1, fileId: await drawingFile('GF electrical layout.pdf'), createdById: pm.userId } },
    },
  });
  return true;
}
