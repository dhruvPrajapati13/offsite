/**
 * Demo data for BOQ and billing, purchase orders, subcontracts, equipment, planning, to-dos and Finance, on the first demo
 * project. It is entered through the API as the demo users would enter it, so numbers, limits, approvals and postings
 * follow the app's own rules. Each part is skipped if the company already uses that module.
 */
import { spawn, spawnSync } from 'node:child_process';
import { rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { addDaysIso, todayIso } from '@offsite/shared';
import type { PrismaClient } from '../src/generated/prisma/client.js';

const today = todayIso();
const day = (n: number) => addDaysIso(today, n);
const nextMonday = day(((8 - new Date(today).getUTCDay()) % 7) || 7);

// Whatever the API returns; this file only picks ids out of it.
// oxlint-disable-next-line typescript/no-explicit-any
type Json = any;
type Call = (method: 'GET' | 'POST' | 'PUT' | 'PATCH', path: string, body?: object) => Promise<Json>;

const freePort = () =>
  new Promise<number>((ok, fail) => {
    const s = createServer();
    s.once('error', fail);
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address() as { port: number };
      s.close(() => ok(port));
    });
  });

/** Runs the API on a spare port while `work` uses it. Compiled first, because Nest needs decorator metadata. */
async function withApi(work: (url: string) => Promise<void>) {
  const root = join(import.meta.dirname, '..');
  const out = join(root, 'dist-seed');
  const tsc = spawnSync(process.execPath, [join(root, 'node_modules/typescript/bin/tsc'), '-p', 'tsconfig.build.json', '--outDir', out, '--incremental', 'false', '--declaration', 'false', '--sourceMap', 'false'], { cwd: root, encoding: 'utf8' });
  if (tsc.status !== 0) throw new Error(`The API doesn't compile:\n${tsc.stdout}`);
  const port = await freePort();
  // No mail and no monitoring for made-up records.
  const api = spawn(process.execPath, [join(out, 'main.js')], { cwd: root, env: { ...process.env, NODE_OPTIONS: '', PORT: String(port), MAIL_TRANSPORT: 'off', OBSERVE_APP_KEY: '' }, stdio: ['ignore', 'ignore', 'pipe'] });
  let errors = '';
  api.stderr.on('data', (d) => (errors += d));
  const closed = new Promise<void>((ok) => api.once('close', () => ok()));
  try {
    const url = `http://127.0.0.1:${port}`;
    for (let i = 0; ; i++) {
      if (await fetch(`${url}/health`).then((r) => r.ok, () => false)) break;
      if (api.exitCode !== null || i > 240) throw new Error(`The API didn't start:\n${errors.slice(-3000)}`);
      await new Promise((r) => setTimeout(r, 250));
    }
    await work(url);
  } finally {
    api.kill();
    await closed;
    await rm(out, { recursive: true, force: true });
  }
}

export async function seedModules(prisma: PrismaClient, companyId: string, password: string) {
  const project = await prisma.project.findFirst({ where: { companyId, name: 'Green Valley Residency' } });
  if (!project) return false;
  const missing = {
    boq: !(await prisma.boq.count({ where: { companyId } })),
    purchasing: !(await prisma.purchaseOrder.count({ where: { companyId } })),
    subcontracts: !(await prisma.workOrder.count({ where: { companyId } })),
    equipment: !(await prisma.equipment.count({ where: { companyId } })),
    planning: !(await prisma.taskBaseline.count({ where: { projectId: project.id } })),
    todos: !(await prisma.todo.count({ where: { companyId } })),
    finance: !(await prisma.transaction.count({ where: { companyId, type: 'party_payment' } })),
  };
  if (!Object.values(missing).some(Boolean)) return false;

  const byName = <T extends { id: string; name: string }>(rows: T[]) => (name: string) => {
    const row = rows.find((r) => r.name === name);
    if (!row) throw new Error(`"${name}" isn't in the demo data any more`);
    return row.id;
  };
  const task = byName(await prisma.task.findMany({ where: { projectId: project.id, deletedAt: null } }));
  const party = byName(await prisma.party.findMany({ where: { companyId, deletedAt: null } }));
  const material = byName(await prisma.material.findMany({ where: { companyId, deletedAt: null } }));
  const costCodes = new Map((await prisma.costCode.findMany({ where: { companyId } })).map((c) => [c.code, c.id]));
  const account = await prisma.account.findFirstOrThrow({ where: { companyId, type: 'bank' }, orderBy: { createdAt: 'asc' } });
  const member = async (email: string) => (await prisma.companyMember.findFirstOrThrow({ where: { companyId, user: { email } } })).id;
  const [pmId, siteId] = [await member('pm@offsite.test'), await member('site@offsite.test')];

  await withApi(async (url) => {
    const signIn = async (email: string): Promise<Call> => {
      const send = async (method: string, path: string, body?: object, token?: string) => {
        const res = await fetch(url + path, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
        const text = await res.text();
        if (!res.ok) throw new Error(`${email}: ${method} ${path.replace(/[0-9a-f-]{36}/g, ':id')} was refused (${res.status}): ${text}`);
        return text ? JSON.parse(text) : null;
      };
      const { accessToken } = await send('POST', '/auth/login', { email, password });
      return (method, path, body) => send(method, `/companies/${companyId}${path}`, body, accessToken);
    };
    const admin = await signIn('admin@offsite.test');
    const pm = await signIn('pm@offsite.test');
    const site = await signIn('site@offsite.test');
    const p = `/projects/${project.id}`;
    /** Approves a document as the Admin if the company's own rules left it waiting. */
    const approve = async (docType: string, doc: { id: string; approvalStatus: string }) => {
      if (doc.approvalStatus !== 'pending') return;
      const view = await admin('GET', `/approvals/for/${docType}/${doc.id}`);
      await admin('POST', `/approvals/${view.id}/decision`, { decision: 'approve' });
    };
    const pay = (type: 'payment_in' | 'payment_out', partyId: string, billId: string, amount: number, reference: string) =>
      admin('POST', `${p}/transactions`, { type, date: today, partyId, accountId: account.id, paymentMode: 'bank_transfer', reference, amount, settlements: [{ billId, amount }] });

    if (missing.boq) {
      const client = party('Green Valley Developers');
      const { id } = await admin('POST', `${p}/boqs`, { title: 'Superstructure and finishes', date: day(-25), clientId: client, retentionPct: 5, terms: 'Running bills once a month. Payment within 15 days of the bill.' });
      const boq = `${p}/boqs/${id}`;
      const section = async (name: string) => (await admin('POST', `${boq}/sections`, { name })).id as string;
      const structure = await section('Structure');
      const finishes = await section('Masonry and finishes');
      const services = await section('Services');
      const item = async (body: object) => (await admin('POST', `${boq}/items`, { markupPct: 20, gstRate: 18, hsn: '9954', ...body })).id as string;
      const columns = await item({
        sectionId: structure, code: 'S-01', name: 'RCC columns, ground floor, M25', unit: 'nos', quantity: 48, costCodeId: costCodes.get('CC-01'),
        components: [
          { kind: 'material', name: 'RMC M25', unit: 'cum', quantity: 0.9, rate: 5600 },
          { kind: 'material', name: 'TMT steel', unit: 'kg', quantity: 95, rate: 58 },
          { kind: 'labour', name: 'Bar bending, shuttering and casting', unit: 'day', quantity: 3, rate: 850 },
        ],
      });
      const slab = await item({ sectionId: structure, code: 'S-02', name: 'First floor slab, 150 mm', unit: 'sqm', quantity: 1250, unitCost: 1450, costCodeId: costCodes.get('CC-01') });
      const bricks = await item({ sectionId: finishes, code: 'F-01', name: 'AAC blockwork, 200 mm', unit: 'cum', quantity: 310, unitCost: 5600 });
      const plaster = await item({ sectionId: finishes, code: 'F-02', name: 'Internal plaster, 12 mm', unit: 'sqm', nos: 4, length: 95, height: 3, unitCost: 260 });
      const power = await item({ sectionId: services, code: 'E-01', name: 'Temporary site electrification', unit: 'lot', quantity: 1, unitCost: 95000, costCodeId: costCodes.get('CC-03') });
      const links: [string, string, number][] = [[columns, 'GF columns', 48], [slab, 'First floor slab', 1250], [bricks, 'GF brickwork', 310], [power, 'Temporary site electrification', 1]];
      for (const [itemId, name, quantity] of links) await admin('PUT', `${boq}/items/${itemId}/tasks`, { links: [{ taskId: task(name), quantity }] });
      await admin('POST', `${boq}/agree`, { note: 'Agreed with the client’s architect' });
      await admin('POST', `${boq}/items/${plaster}/measurements`, { date: day(-2), quantity: 180, note: 'Stair lobby and store rooms' });
      const bill = await admin('POST', `${boq}/invoices`, { kind: 'ra', date: day(-1), clientId: client, retentionPct: 5, lines: [{ boqItemId: columns, quantity: 10 }, { boqItemId: power, quantity: 0.5 }, { boqItemId: plaster, quantity: 120 }] });
      await approve('transaction', bill);
      await pay('payment_in', client, bill.id, 150000, 'RTGS 10418');
      await admin('POST', `${boq}/proformas`, { kind: 'ra', date: today, clientId: client, retentionPct: 5, lines: [{ boqItemId: columns, quantity: 8 }] });

      // A second one still being priced, billed by milestone.
      const wall = await admin('POST', `${p}/boqs`, { title: 'Compound wall and gate', date: today, clientId: client });
      await admin('POST', `${p}/boqs/${wall.id}/items`, { name: 'Compound wall, 1.8 m high', unit: 'm', quantity: 210, unitCost: 4200, markupPct: 15, gstRate: 18, hsn: '9954' });
      await admin('POST', `${p}/boqs/${wall.id}/items`, { name: 'MS sliding gate, 6 m', unit: 'nos', quantity: 1, unitCost: 135000, markupPct: 15, gstRate: 18, hsn: '7308' });
      await admin('POST', `${p}/boqs/${wall.id}/milestones`, { name: 'Advance on work order', pct: 20, gstRate: 18, dueDate: day(10) });
      await admin('POST', `${p}/boqs/${wall.id}/milestones`, { name: 'Wall complete', pct: 60, gstRate: 18, dueDate: day(50) });

      const budget = { 'CC-01': 19500000, 'CC-02': 14200000, 'CC-03': 3600000, 'CC-06': 8200000, 'CC-07': 1200000, 'CC-08': 1800000 };
      await admin('PUT', `${p}/budget`, { lines: Object.entries(budget).filter(([c]) => costCodes.has(c)).map(([c, amount]) => ({ costCodeId: costCodes.get(c), amount })) });
    }

    if (missing.purchasing) {
      const [cement, sand] = [material('OPC 53 Cement'), material('River Sand')];
      const vendor = party('Shree Cement Traders');
      const request = await site('POST', `${p}/material-requests`, { date: day(-7), notes: 'For ground floor columns and plaster', lines: [{ materialId: cement, quantity: 200 }, { materialId: sand, quantity: 40 }] });
      await admin('POST', `${p}/material-requests/${request.id}/decision`, { decision: 'approve' });
      const lineOf = (id: string) => request.lines.find((l: Json) => l.material?.id === id || l.materialId === id).id as string;
      const po = await admin('POST', `${p}/purchase-orders`, { date: day(-6), vendorId: vendor, deliveryDate: day(3), deliverTo: 'Site store, gate 2', terms: 'Payment within 30 days of the bill.\nBags older than 60 days will be sent back.', lines: [{ materialId: cement, requestLineId: lineOf(cement), quantity: 200, rate: 372, gstRate: 18 }] });
      await approve('purchase_order', po);
      const grn = await site('POST', `${p}/material-entries/received`, { date: day(-3), partyId: vendor, deliveryChallan: 'DC-4478', vehicleNo: 'MP09 GH 2231', lines: [{ materialId: cement, quantity: 120, orderLineId: po.lines[0].id }] });
      const bill = await admin('POST', `${p}/material-bills`, { date: day(-2), partyId: vendor, reference: 'SCT/1231', costCodeId: costCodes.get('CC-01'), lines: [{ materialId: cement, quantity: 120, rate: 372, gstRate: 18, receivedLineId: grn.lines[0].id }] });
      await approve('transaction', bill);
      await pay('payment_out', vendor, bill.id, 30000, 'NEFT 4688');
      const next = await admin('POST', `${p}/purchase-orders`, { date: day(-1), vendorId: party('Narmada Sand Suppliers'), deliveryDate: day(4), lines: [{ materialId: sand, requestLineId: lineOf(sand), quantity: 40, rate: 1850, gstRate: 5 }] });
      await approve('purchase_order', next);
    }

    if (missing.subcontracts) {
      const partyId = party('Sai Electricals');
      const wo = await admin('POST', `${p}/work-orders`, {
        title: 'Electrical conduits and wiring, ground floor', date: day(-18), partyId, startDate: day(-15), endDate: day(30), retentionPct: 5, costCodeId: costCodes.get('CC-03'), terms: 'Work is measured every Saturday.',
        items: [
          { description: 'PVC conduit in slab and walls, 25 mm', unit: 'm', quantity: 900, rate: 85, gstRate: 18, hsn: '9954' },
          { description: 'Wiring for light points', unit: 'nos', quantity: 160, rate: 650, gstRate: 18, hsn: '9954' },
        ],
      });
      await approve('work_order', wo);
      const url = `${p}/work-orders/${wo.id}`;
      const [conduit, points] = wo.items as { id: string }[];
      await admin('POST', `${url}/measurements`, { itemId: conduit.id, date: day(-9), quantity: 320, note: 'Grid 1 to 4' });
      await admin('POST', `${url}/measurements`, { itemId: conduit.id, date: day(-2), quantity: 210, note: 'Grid 5 to 7' });
      await admin('POST', `${url}/measurements`, { itemId: points.id, date: day(-2), quantity: 24 });
      const billed = await admin('POST', `${url}/bills`, { date: day(-8), reference: 'SE/077', retentionPct: 5, lines: [{ itemId: conduit.id, quantity: 320 }] });
      const bill = billed.bills.find((b: Json) => b.id === billed.billId);
      await approve('transaction', bill);
      await pay('payment_out', partyId, bill.id, 20000, 'NEFT 4690');
    }

    if (missing.equipment) {
      const add = async (path: string, body: object) => (await admin('POST', path, body)).id as string;
      const fuelVendor = await add('/parties', { type: 'vendor', name: 'Rajwada Fuel Station' });
      const hire = await add('/parties', { type: 'vendor', name: 'Indore Earthmovers' });
      const diesel = await add('/materials', { name: 'Diesel', unit: 'litres', hsnCode: '2710' });
      await site('POST', `${p}/material-entries/received`, { date: day(-8), partyId: fuelVendor, deliveryChallan: 'RF-2207', lines: [{ materialId: diesel, quantity: 400 }] });
      const machine = async (body: object) => {
        const id = await add('/equipment', { fuelMaterialId: diesel, ...body });
        await admin('POST', `/equipment/${id}/moves`, { projectId: project.id, date: day(-20) });
        return id;
      };
      const jcb = await machine({ name: 'JCB 3DX backhoe loader', code: 'MP09 DA 4417', category: 'Earthmoving', make: 'JCB', model: '3DX', measure: 'clock', unit: 'hours', expectedMileage: 0.22, ownership: 'rented', vendorId: hire, rentRate: 1200, rentPer: 'hour', serviceReading: 2300 });
      const mixer = await machine({ name: 'Concrete mixer 10/7', code: 'CM-01', category: 'Concreting', make: 'Universal', measure: 'clock', unit: 'hours', expectedMileage: 0.6, ownership: 'owned', purchaseDate: '2025-04-12', purchaseAmount: 185000, serviceDate: day(12) });
      let meter = 2241;
      for (const [n, hours, idle] of [[-6, 6.5, 1], [-5, 7, 0.5], [-3, 5.5, 2], [-1, 8, 0]]) {
        await site('POST', `/equipment/${jcb}/readings`, { date: day(n), opening: meter, closing: meter + hours, idleHours: idle, operator: 'Kailash' });
        meter += hours;
      }
      await site('POST', `/equipment/${mixer}/readings`, { date: day(-3), opening: 410, closing: 415, operator: 'Shyam Lal', taskId: task('GF columns') });
      for (const [n, equipmentId, quantity] of [[-6, jcb, 60], [-3, jcb, 65], [-3, mixer, 9]] as const)
        await site('POST', `${p}/material-entries/usage`, { type: 'used', date: day(n), equipmentId, lines: [{ materialId: diesel, quantity }] });
      await admin('POST', `/equipment/${jcb}/documents`, { name: 'Insurance', number: 'OG-26-1149', expiresOn: day(9) });
      await admin('POST', `/equipment/${jcb}/documents`, { name: 'Fitness certificate', number: 'FC-88120', expiresOn: day(210) });
      await approve('transaction', await admin('POST', `${p}/transactions`, { type: 'expense', date: day(-4), accountId: account.id, amount: 6400, gstRate: 18, equipmentId: jcb, costCodeId: costCodes.get('CC-08'), notes: 'Hydraulic hose replaced' }));
    }

    if (missing.planning) {
      await pm('POST', `${p}/tasks/baselines`, { name: 'Plan agreed with the client' });
      const slab = `${p}/tasks/${task('First floor slab')}`;
      await pm('PUT', `${slab}/resources`, { resources: [{ kind: 'material', materialId: material('RMC M25'), quantity: 190 }, { kind: 'material', materialId: material('TMT Bar Fe550D 12mm'), quantity: 14 }, { kind: 'labour', trade: 'Bar bender', quantity: 45 }, { kind: 'labour', trade: 'Mason', quantity: 30 }] });
      await site('POST', `${p}/tasks/${task('Footings and plinth beams')}/delays`, { kind: 'delay', category: 'material', date: day(-12), days: 4, reason: 'Steel for the last plinth beams came late' });
      await site('POST', `${slab}/delays`, { kind: 'at_risk', category: 'design', date: day(-1), days: 3, reason: 'Slab reinforcement drawing isn’t approved yet' });
    }

    if (missing.todos) {
      const todo = async (as: Call, body: object) => (await as('POST', `${p}/todos`, body)).id as string;
      await todo(pm, { title: 'Get the slab reinforcement drawing approved', assigneeId: pmId, taskId: task('First floor slab'), dueDate: day(2), dueTime: '17:00', priority: 'high' });
      const cubes = await todo(pm, { title: 'Send cube samples of columns C11 to C18 for testing', assigneeId: siteId, taskId: task('GF columns'), dueDate: day(1), description: 'Three cubes for each pour. Write the grid number on each.' });
      await site('POST', `${p}/todos/${cubes}/comments`, { body: 'Moulds are ready, collecting tomorrow morning.' });
      await todo(site, { title: 'Safety talk with the crew', assigneeId: siteId, dueDate: nextMonday, dueTime: '08:30', repeat: { kind: 'weekdays', days: [1], until: day(90) } });
      await todo(pm, { title: 'Call the client about the balance on RA-01', assigneeId: pmId, dueDate: day(-1), isPrivate: true });
      const done = await todo(pm, { title: 'Mark column positions on the plinth', assigneeId: siteId, taskId: task('GF columns'), dueDate: day(-4), priority: 'low' });
      await site('PATCH', `${p}/todos/${done}/status`, { status: 'done' });
    }

    if (missing.finance) {
      const add = async (path: string, body: object) => (await admin('POST', path, body)).id as string;
      const [client, cement] = [party('Green Valley Developers'), party('Shree Cement Traders')];
      // Bills not fully paid: one for the site office, one for a hired machine.
      const landlord = await add('/parties', { type: 'vendor', name: 'Vijay Nagar Properties' });
      await approve('transaction', await admin('POST', `${p}/transactions`, {
        type: 'purchase', date: day(-3), partyId: landlord, reference: 'VNP/31', dueDate: day(12), costCodeId: costCodes.get('CC-07'), gstRate: 18, notes: 'Site office cabin, this month',
        items: [{ description: 'Porta cabin rent', quantity: 1, unit: 'month', rate: 18000 }], charges: 1200, discount: 500, paidAmount: 8000, accountId: account.id, paymentMode: 'upi',
      }));
      const jcb = await prisma.equipment.findFirst({ where: { companyId, name: 'JCB 3DX backhoe loader' }, select: { id: true, vendorId: true } });
      if (jcb?.vendorId)
        await approve('transaction', await admin('POST', `${p}/transactions`, {
          type: 'purchase', date: day(-1), partyId: jcb.vendorId, reference: 'IE/208', dueDate: day(20), costCodeId: costCodes.get('CC-08'), gstRate: 18, equipmentId: jcb.id, periodFrom: day(-6), periodTo: day(-1),
          items: [{ description: 'JCB hire', quantity: 27, unit: 'hours', rate: 1200 }],
        }));
      // The client paid a supplier directly.
      await approve('transaction', await admin('POST', `${p}/transactions`, { type: 'party_payment', date: day(-2), chargedToPartyId: client, partyId: cement, amount: 100000, paymentMode: 'bank_transfer', reference: 'UTR 88213', notes: 'Paid straight to the cement supplier' }));
      // Empty bags sold out of the store.
      const bags = await add('/materials', { name: 'Empty cement bags', unit: 'nos' });
      await site('POST', `${p}/material-entries/received`, { date: day(-5), lines: [{ materialId: bags, quantity: 600 }], notes: 'Collected from the store' });
      const buyer = await add('/parties', { type: 'client', name: 'Khajrana Scrap Traders' });
      await approve('transaction', await admin('POST', `${p}/material-bills/sales`, { date: day(-1), partyId: buyer, dueDate: day(6), lines: [{ materialId: bags, quantity: 450, rate: 6, gstRate: 5 }] }));
      await admin('POST', `${p}/proformas`, { date: today, clientId: client, gstRate: 18, items: [{ description: 'Design changes for the clubhouse', quantity: 1, rate: 65000 }, { description: 'Extra site visits by the architect', quantity: 3, unit: 'nos', rate: 4500 }], notes: 'Valid for 15 days' });
      const po = await prisma.purchaseOrder.findFirst({ where: { companyId, projectId: project.id, status: 'open', approvalStatus: 'approved', vendor: { name: 'Narmada Sand Suppliers' } }, select: { id: true, vendorId: true } });
      if (po)
        await site('POST', '/finance/payment-requests', { kind: 'order_advance', orderId: po.id, partyId: po.vendorId, projectId: project.id, amount: 25000, purpose: 'Advance before the sand is loaded', neededBy: day(2), costCodeId: costCodes.get('CC-01'), paymentMode: 'bank_transfer', accountId: account.id });
    }
  });
  return true;
}
