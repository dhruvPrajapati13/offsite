import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { auth, createTestApp, login, registerCompany, uniqueEmail, type Session } from './helpers.js';

const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/** Follows the demo video: request → approve → receive at site → use → transfer → bill → return → reports. */
describe('Material section (e2e)', () => {
  let app: INestApplication;
  let http: ReturnType<INestApplication['getHttpServer']>;
  let owner: Session;
  let c: string; // /companies/:id
  let p: string; // tower A
  let q: string; // tower B
  let towerA: string;
  let towerB: string;
  let engineer: { token: string; memberId: string };
  let manager: { token: string; memberId: string };
  let roles: Record<string, string>;

  let cementCat: string;
  let ppc: string; // PPC Cement, bags
  let opc: string;
  let vendorId: string;
  let taskId: string;
  let requestId: string;
  let requestLineId: string;
  let grnLineId: string;
  let transferId: string;
  let billId: string;

  const as = (token: string) => ({
    get: (url: string) => request(http).get(url).set(auth(token)),
    post: (url: string) => request(http).post(url).set(auth(token)),
    patch: (url: string) => request(http).patch(url).set(auth(token)),
    put: (url: string) => request(http).put(url).set(auth(token)),
    del: (url: string) => request(http).delete(url).set(auth(token)),
  });

  async function invite(roleKey: string, projectIds: string[]) {
    const email = uniqueEmail(roleKey);
    const res = await as(owner.token).post(`${c}/members`).send({ name: `${roleKey} person`, email, roleId: roles[roleKey], projectIds }).expect(201);
    const session = await login(app, email, res.body.temporaryPassword);
    return { token: session.accessToken, memberId: res.body.memberId as string };
  }

  const stockOf = async (base: string, materialId: string) => {
    const res = await as(owner.token).get(`${base}/materials`).expect(200);
    for (const g of res.body.groups) for (const i of g.items) if (i.material.id === materialId) return i;
    return null;
  };

  beforeAll(async () => {
    app = await createTestApp();
    http = app.getHttpServer();
    owner = await registerCompany(app, 'Arya Buildcon');
    c = `/companies/${owner.companyId}`;
    towerA = (await as(owner.token).post(`${c}/projects`).send({ name: 'Arya Heights – Tower A' }).expect(201)).body.id;
    towerB = (await as(owner.token).post(`${c}/projects`).send({ name: 'Arya Heights – Tower B' }).expect(201)).body.id;
    p = `${c}/projects/${towerA}`;
    q = `${c}/projects/${towerB}`;
    const r = await as(owner.token).get(`${c}/roles`).expect(200);
    roles = Object.fromEntries(r.body.map((x: { key: string; id: string }) => [x.key, x.id]));
    engineer = await invite('site_engineer', [towerA]);
    manager = await invite('project_manager', [towerA, towerB]);
    vendorId = (await as(owner.token).post(`${c}/parties`).send({ type: 'vendor', name: 'Shree Ganesh Hardware' }).expect(201)).body.id;
    taskId = (
      await as(owner.token)
        .post(`${p}/tasks`)
        .send({ name: 'Slab & beam concreting', startDate: today(), endDate: today(), unit: 'cum', plannedQty: 100 })
        .expect(201)
    ).body.id;
  });

  afterAll(async () => {
    await app.close();
  });

  describe('library', () => {
    it('creates categories and materials, searchable', async () => {
      cementCat = (await as(owner.token).post(`${c}/material-categories`).send({ name: 'Cement & Concrete' }).expect(201)).body.id;
      ppc = (await as(owner.token).post(`${c}/materials`).send({ name: 'PPC Cement', unit: 'bags', categoryId: cementCat }).expect(201)).body.id;
      opc = (await as(engineer.token).post(`${c}/materials`).send({ name: 'OPC 53 Cement', unit: 'bags', categoryId: cementCat }).expect(201)).body.id;
      const list = await as(owner.token).get(`${c}/materials?search=ppc`).expect(200);
      expect(list.body).toHaveLength(1);
      expect(list.body[0]).toMatchObject({ id: ppc, name: 'PPC Cement', unit: 'bags', category: { id: cementCat, name: 'Cement & Concrete' } });
      const cats = await as(owner.token).get(`${c}/material-categories`).expect(200);
      expect(cats.body[0]).toMatchObject({ name: 'Cement & Concrete', materialCount: 2 });
    });

    it('refuses duplicates and deleting a category in use, and hides other companies', async () => {
      const dup = await as(owner.token).post(`${c}/materials`).send({ name: 'ppc cement', unit: 'bags' }).expect(400);
      expect(dup.body.message).toMatch(/already in the library/);
      await as(owner.token).del(`${c}/material-categories/${cementCat}`).expect(400);
      const other = await registerCompany(app, 'Other Co');
      await request(http).get(`${c}/materials`).set(auth(other.token)).expect(404);
    });
  });

  describe('project materials and estimate', () => {
    it('adds materials to the project and sets an estimate', async () => {
      await as(engineer.token).post(`${p}/materials`).send({ materialIds: [ppc, opc] }).expect(201);
      await as(owner.token).put(`${p}/materials/${ppc}/estimate`).send({ estimatedQty: 600 }).expect(200);
      const res = await as(owner.token).get(`${p}/materials`).expect(200);
      expect(res.body.groups[0].category.name).toBe('Cement & Concrete');
      expect(res.body.groups[0].items.find((i: { material: { id: string } }) => i.material.id === ppc)).toMatchObject({ estimated: 600, received: 0, stock: 0 });
      expect(res.body.counts).toEqual({ pendingReceive: 0, pendingRequests: 0 });
      const detail = await as(owner.token).get(`${p}/materials/${ppc}`).expect(200);
      expect(detail.body).toMatchObject({ estimated: 600, stockIn: 0, stockOut: 0, stock: 0, entries: [] });
    });
  });

  describe('material requests', () => {
    it('site engineer raises a request that waits in Pending', async () => {
      const res = await as(engineer.token)
        .post(`${p}/material-requests`)
        .send({ date: today(), lines: [{ materialId: ppc, quantity: 500 }], notes: 'For slab' })
        .expect(201);
      expect(res.body).toMatchObject({ number: 'MR-1', status: 'pending' });
      requestId = res.body.id;
      requestLineId = res.body.lines[0].id;
      const pending = await as(owner.token).get(`${p}/material-requests?tab=pending`).expect(200);
      expect(pending.body).toHaveLength(1);
      expect(pending.body[0]).toMatchObject({ number: 'MR-1', quantity: 500, inStock: 0, canDecide: true, material: { name: 'PPC Cement', unit: 'bags' } });
      const counts = (await as(owner.token).get(`${p}/materials`).expect(200)).body.counts;
      expect(counts.pendingRequests).toBe(1);
    });

    it('only approvers decide; the owner approves with a comment', async () => {
      const asEngineer = await as(engineer.token).get(`${p}/material-requests?tab=pending`).expect(200);
      expect(asEngineer.body[0].canDecide).toBe(false);
      await as(engineer.token).post(`${p}/material-requests/${requestId}/decision`).send({ decision: 'approve' }).expect(403);
      await as(owner.token).post(`${p}/material-requests/${requestId}/decision`).send({ decision: 'approve', comment: 'OK, order Ultratech' }).expect(200);
      const approved = await as(owner.token).get(`${p}/material-requests?tab=approved`).expect(200);
      expect(approved.body.map((r: { lineId: string }) => r.lineId)).toEqual([requestLineId]);
      await as(owner.token).post(`${p}/material-requests/${requestId}/decision`).send({ decision: 'reject' }).expect(400);
    });

    it('follows an approval rule when one exists, and rejects', async () => {
      const rule = await as(owner.token)
        .post(`${c}/approval-rules`)
        .send({ docType: 'material_request', name: 'PM approves', levels: [{ roleId: roles.project_manager }] })
        .expect(201);
      const mr = await as(engineer.token).post(`${p}/material-requests`).send({ date: today(), lines: [{ materialId: opc, quantity: 20 }] }).expect(201);
      expect(mr.body.number).toBe('MR-2');
      const rows = (await as(manager.token).get(`${p}/material-requests?tab=pending`).expect(200)).body;
      const row = rows.find((r: { requestId: string }) => r.requestId === mr.body.id);
      expect(row.approvalRequestId).toBeTruthy();
      expect(row.canDecide).toBe(true);
      await as(manager.token).post(`${p}/material-requests/${mr.body.id}/decision`).send({ decision: 'reject', comment: 'Not needed' }).expect(200);
      const rejected = await as(owner.token).get(`${p}/material-requests?tab=rejected`).expect(200);
      expect(rejected.body.map((r: { requestId: string }) => r.requestId)).toContain(mr.body.id);
      await as(owner.token).del(`${c}/approval-rules/${rule.body.id}`).expect(204);
    });

    it('marks approved lines ordered', async () => {
      const other = await as(engineer.token).post(`${p}/material-requests`).send({ date: today(), lines: [{ materialId: opc, quantity: 10 }] }).expect(201);
      await as(owner.token).post(`${p}/material-requests/${other.body.id}/decision`).send({ decision: 'approve' }).expect(200);
      await as(owner.token).post(`${p}/material-requests/mark-ordered`).send({ lineIds: [other.body.lines[0].id], partyId: vendorId }).expect(200);
      const ordered = await as(owner.token).get(`${p}/material-requests?tab=ordered`).expect(200);
      expect(ordered.body[0]).toMatchObject({ requestId: other.body.id, orderedParty: { id: vendorId } });
    });
  });

  describe('receive, use, transfer', () => {
    it('lists approved request items as pending to receive', async () => {
      const res = await as(owner.token).get(`${p}/material-entries/pending-receive`).expect(200);
      const lines = res.body.requestItems.flatMap((g: { lines: unknown[] }) => g.lines);
      expect(lines.find((l: { lineId: string }) => l.lineId === requestLineId)).toMatchObject({ number: 'MR-1', remaining: 500 });
    });

    it('receives part of a request (GRN)', async () => {
      const photo = await as(engineer.token)
        .post(`${p}/attachments`)
        .attach('file', Buffer.from([0xff, 0xd8, 0xff, 0xe0]), { filename: 'challan.jpg', contentType: 'image/jpeg' })
        .expect(201);
      const res = await as(engineer.token)
        .post(`${p}/material-entries/received`)
        .send({
          date: today(),
          partyId: vendorId,
          deliveryChallan: 'DC-7781',
          vehicleNo: 'UP16 BT 4412',
          lines: [{ materialId: ppc, quantity: 400, requestLineId }],
          attachmentIds: [photo.body.id],
        })
        .expect(201);
      expect(res.body).toMatchObject({ type: 'received', number: 'GRN-1', deliveryChallan: 'DC-7781' });
      grnLineId = res.body.lines[0].id;
      expect(await stockOf(p, ppc)).toMatchObject({ received: 400, stock: 400 });
      const ordered = await as(owner.token).get(`${p}/material-requests?tab=ordered`).expect(200);
      expect(ordered.body.find((r: { lineId: string }) => r.lineId === requestLineId)).toMatchObject({ received: 400, fullyReceived: false });
      const pending = await as(owner.token).get(`${p}/material-entries/pending-receive`).expect(200);
      const line = pending.body.requestItems.flatMap((g: { lines: { lineId: string }[] }) => g.lines).find((l: { lineId: string }) => l.lineId === requestLineId);
      expect(line.remaining).toBe(100);
    });

    it('uses material against a task and refuses more than in stock', async () => {
      await as(engineer.token)
        .post(`${p}/material-entries/usage`)
        .send({ type: 'used', date: today(), taskId, equipment: 'Mixer 1', lines: [{ materialId: ppc, quantity: 300 }] })
        .expect(201);
      expect(await stockOf(p, ppc)).toMatchObject({ received: 400, stock: 100 });
      const tooMuch = await as(engineer.token)
        .post(`${p}/material-entries/usage`)
        .send({ type: 'used', date: today(), lines: [{ materialId: ppc, quantity: 60 }, { materialId: ppc, quantity: 41 }] })
        .expect(400);
      expect(tooMuch.body.errors[0].message).toBe('Only 100 bags in stock');
      const badTask = await as(engineer.token)
        .post(`${q.replace(towerB, towerA)}/material-entries/usage`)
        .send({ type: 'used', date: today(), taskId: towerB, lines: [{ materialId: ppc, quantity: 1 }] })
        .expect(400);
      expect(badTask.body.message).toMatch(/task/i);
    });

    it('transfers to another project with a money entry, received there once', async () => {
      const res = await as(manager.token)
        .post(`${p}/material-entries/transfer-out`)
        .send({ date: today(), toProjectId: towerB, lines: [{ materialId: ppc, quantity: 50, rate: 335, gstRate: 18 }], vehicleNo: 'UP16 CT 2210' })
        .expect(201);
      expect(res.body).toMatchObject({ type: 'transfer_out', number: 'DC-1' });
      transferId = res.body.id;
      expect(await stockOf(p, ppc)).toMatchObject({ stock: 50 });
      const txs = await as(owner.token).get(`${p}/transactions?type=material_transfer`).expect(200);
      expect(txs.body.items[0]).toMatchObject({ total: 19765, reference: 'DC-1' });

      const pendingB = await as(owner.token).get(`${q}/material-entries/pending-receive`).expect(200);
      expect(pendingB.body.transfers[0]).toMatchObject({ entryId: transferId, number: 'DC-1', fromProject: { id: towerA } });
      expect((await as(owner.token).get(`${q}/materials`).expect(200)).body.counts.pendingReceive).toBe(1);
      await as(manager.token).post(`${q}/material-entries/${transferId}/transfer-in`).send({ date: today(), lines: [{ materialId: ppc, defectQty: 0 }] }).expect(201);
      expect(await stockOf(q, ppc)).toMatchObject({ received: 50, stock: 50 });
      await as(manager.token).post(`${q}/material-entries/${transferId}/transfer-in`).send({ date: today() }).expect(400);
      await as(owner.token).del(`${p}/material-entries/${transferId}`).expect(400);
    });

    it('records wastage and shows the material history', async () => {
      await as(engineer.token).post(`${p}/material-entries/usage`).send({ type: 'wastage', date: today(), lines: [{ materialId: ppc, quantity: 5 }] }).expect(201);
      const detail = await as(owner.token).get(`${p}/materials/${ppc}`).expect(200);
      expect(detail.body).toMatchObject({ stockIn: 400, stockOut: 355, stock: 45 });
      expect(detail.body.entries.map((e: { type: string; quantity: number }) => [e.type, e.quantity])).toEqual(
        expect.arrayContaining([
          ['received', 400],
          ['used', -300],
          ['transfer_out', -50],
          ['wastage', -5],
        ]),
      );
      const recent = await as(owner.token).get(`${p}/material-entries`).expect(200);
      expect(recent.body.length).toBe(4);
    });

    it('refuses deleting a receipt that later movements depend on', async () => {
      const grn = (await as(owner.token).get(`${p}/material-entries?type=received`).expect(200)).body[0];
      await as(owner.token).del(`${p}/material-entries/${grn.id}`).expect(400);
    });
  });

  describe('bills and returns', () => {
    it('lists unbilled received items by vendor and bills them', async () => {
      const vendors = await as(owner.token).get(`${p}/material-bills/unbilled`).expect(200);
      expect(vendors.body).toEqual([{ party: { id: vendorId, name: 'Shree Ganesh Hardware' }, count: 1 }]);
      const items = await as(owner.token).get(`${p}/material-bills/unbilled/${vendorId}`).expect(200);
      expect(items.body[0]).toMatchObject({ lineId: grnLineId, grn: 'GRN-1', quantity: 400, requestNumber: 'MR-1', material: { id: ppc } });
      // The challan and photo from receiving come along, for whoever prepares the bill.
      expect(items.body[0].receipt).toMatchObject({ deliveryChallan: 'DC-7781', vehicleNo: 'UP16 BT 4412', attachments: [{ name: 'challan.jpg' }] });

      const bill = await as(owner.token)
        .post(`${p}/material-bills`)
        .send({ date: today(), partyId: vendorId, reference: 'SGH/1187', lines: [{ materialId: ppc, quantity: 400, rate: 335, gstRate: 18, receivedLineId: grnLineId }] })
        .expect(201);
      billId = bill.body.id;
      expect(bill.body).toMatchObject({ type: 'purchase', total: 158120, isMaterial: true });
      expect(bill.body.receipts).toEqual([expect.objectContaining({ grn: 'GRN-1', deliveryChallan: 'DC-7781', attachments: [expect.objectContaining({ name: 'challan.jpg' })] })]);
      expect((await as(owner.token).get(`${p}/material-bills/unbilled`).expect(200)).body).toEqual([]);
      const again = await as(owner.token)
        .post(`${p}/material-bills`)
        .send({ date: today(), partyId: vendorId, lines: [{ materialId: ppc, quantity: 400, rate: 335, receivedLineId: grnLineId }] })
        .expect(400);
      expect(again.body.message).toMatch(/already billed/);
      const ledger = await as(owner.token).get(`${p}/parties/${vendorId}/ledger`).expect(200);
      expect(ledger.body.balance).toBe(-158120);
    });

    it('a bill line added directly also receives the material', async () => {
      const bill = await as(owner.token)
        .post(`${p}/material-bills`)
        .send({ date: today(), partyId: vendorId, lines: [{ materialId: opc, quantity: 10, rate: 400 }] })
        .expect(201);
      expect(await stockOf(p, opc)).toMatchObject({ received: 10, stock: 10 });
      await as(owner.token).del(`${p}/material-bills/${bill.body.id}`).expect(204);
      expect(await stockOf(p, opc)).toMatchObject({ received: 0, stock: 0 });
    });

    it('material bills are changed only from the Material section', async () => {
      await as(owner.token)
        .patch(`${p}/transactions/${billId}`)
        .send({ type: 'purchase', date: today(), partyId: vendorId, items: [{ description: 'x', quantity: 1, rate: 1 }] })
        .expect(400);
      await as(owner.token).del(`${p}/transactions/${billId}`).expect(400);
    });

    it('returns material to the vendor, lowering what we owe and the stock', async () => {
      const before = (await as(owner.token).get(`${p}/transactions`).expect(200)).body.summary;
      const ret = await as(owner.token)
        .post(`${p}/material-bills/returns`)
        .send({ date: today(), partyId: vendorId, lines: [{ materialId: ppc, quantity: 10, rate: 335 }], notes: '10 bags hard and torn on arrival' })
        .expect(201);
      expect(ret.body).toMatchObject({ type: 'material_return', total: 3350, reference: 'MRET-1' });
      expect(await stockOf(p, ppc)).toMatchObject({ stock: 35 });
      const ledger = await as(owner.token).get(`${p}/parties/${vendorId}/ledger`).expect(200);
      expect(ledger.body.balance).toBe(-154770);
      const after = (await as(owner.token).get(`${p}/transactions`).expect(200)).body.summary;
      expect(after.purchases).toBe(before.purchases - 3350);
      const tooMuch = await as(owner.token).post(`${p}/material-bills/returns`).send({ date: today(), partyId: vendorId, lines: [{ materialId: ppc, quantity: 36, rate: 335 }] }).expect(400);
      expect(tooMuch.body.errors[0].message).toBe('Only 35 bags in stock');
    });

    it('raises a payment request against the bill', async () => {
      await as(owner.token).post(`${c}/finance/payment-requests`).send({ kind: 'bill', amount: 100000, purpose: 'Part payment for SGH/1187', projectId: towerA, partyId: vendorId, billId, neededBy: today() }).expect(201);
      const other = (await as(owner.token).post(`${c}/parties`).send({ type: 'vendor', name: 'Balaji Steel' }).expect(201)).body.id;
      await as(owner.token).post(`${c}/finance/payment-requests`).send({ kind: 'bill', amount: 10, purpose: 'Wrong party', projectId: towerA, partyId: other, billId, neededBy: today() }).expect(400);
    });

    it('payments out settle the bill: unpaid → partly paid → paid, with its hisab', async () => {
      const bill = async () => (await as(owner.token).get(`${p}/transactions/${billId}`).expect(200)).body;
      expect((await bill()).billPayment).toMatchObject({ settled: 0, balanceDue: 158120, status: 'unpaid', payments: [] });
      const open = await as(owner.token).get(`${p}/transactions/open-bills?partyId=${vendorId}`).expect(200);
      expect(open.body).toEqual([expect.objectContaining({ id: billId, total: 158120, balanceDue: 158120, isMaterial: true })]);

      const pay = (amount: number, settle: number) =>
        as(owner.token)
          .post(`${p}/transactions`)
          .send({ type: 'payment_out', date: today(), partyId: vendorId, amount, paymentMode: 'cash', settlements: [{ billId, amount: settle }] });
      const first = await pay(50000, 50000).expect(201);
      expect(first.body.settles).toEqual([expect.objectContaining({ billId, amount: 50000, billTotal: 158120 })]);
      expect((await bill()).billPayment).toMatchObject({ settled: 50000, balanceDue: 108120, status: 'partly_paid', payments: [expect.objectContaining({ id: first.body.id, amount: 50000, paymentMode: 'cash' })] });

      // Can't settle more than is due, or more than the payment.
      expect((await pay(200000, 200000).expect(400)).body.errors[0].message).toMatch(/left to settle/);
      expect((await pay(100, 200).expect(400)).body.errors[0].path).toBe('settlements');

      const rest = await pay(110000, 108120).expect(201);
      expect((await bill()).billPayment).toMatchObject({ settled: 158120, balanceDue: 0, status: 'paid' });
      const row = (await as(owner.token).get(`${p}/transactions?type=purchase`).expect(200)).body.items.find((t: { id: string }) => t.id === billId);
      expect(row.billPayment.status).toBe('paid');
      expect((await as(owner.token).get(`${p}/transactions/open-bills?partyId=${vendorId}`).expect(200)).body).toEqual([]);

      // Deleting a payment puts its amount back on the bill.
      await as(owner.token).del(`${p}/transactions/${first.body.id}`).expect(204);
      expect((await bill()).billPayment).toMatchObject({ settled: 108120, balanceDue: 50000, status: 'partly_paid' });
      await as(owner.token).del(`${p}/transactions/${rest.body.id}`).expect(204);
    });

    it('a material bill with a paid amount settles itself', async () => {
      const accountId = (await as(owner.token).post(`${c}/finance/accounts`).send({ name: 'Site cash', type: 'cash' }).expect(201)).body.id;
      const bill = await as(owner.token)
        .post(`${p}/material-bills`)
        .send({ date: today(), partyId: vendorId, lines: [{ materialId: opc, quantity: 2, rate: 500 }], paidAmount: 400, paymentMode: 'cash', accountId })
        .expect(201);
      expect(bill.body.billPayment).toMatchObject({ settled: 400, balanceDue: 600, status: 'partly_paid' });
      await as(owner.token).del(`${p}/material-bills/${bill.body.id}`).expect(204);
    });

    it('deleting a bill frees its received lines', async () => {
      const bill2 = await as(owner.token)
        .post(`${p}/material-bills`)
        .send({ date: today(), partyId: vendorId, lines: [{ materialId: opc, quantity: 1, rate: 1 }] })
        .expect(201);
      await as(owner.token).del(`${p}/material-bills/${bill2.body.id}`).expect(204);
      await as(owner.token).del(`${p}/material-bills/${billId}`).expect(204);
      expect((await as(owner.token).get(`${p}/material-bills/unbilled`).expect(200)).body).toEqual([{ party: { id: vendorId, name: 'Shree Ganesh Hardware' }, count: 1 }]);
    });
  });

  describe('reports', () => {
    const keys = [
      'material-request-items',
      'material-received-used',
      'material-stock',
      'material-unbilled',
      'material-purchase-items',
      'material-stock-movement',
      'material-order-planner',
      'equipment-usage',
    ];
    it('lists the Materials & inventory reports and runs each', async () => {
      const cat = await as(owner.token).get(`${c}/reports`).expect(200);
      const group = (cat.body as { group: string; reports: { key: string }[] }[]).find((g) => g.group === 'materials');
      const listed = group!.reports.map((r) => r.key);
      expect(listed.sort()).toEqual([...keys].sort());
      for (const key of keys) {
        const res = await as(owner.token).get(`${c}/reports/${key}?projectId=${towerA}`);
        expect(res.status).toBe(200);
        expect(res.body.columns.length).toBeGreaterThan(2);
      }
    });

    it('stock report matches the project stock', async () => {
      const res = await as(owner.token).get(`${c}/reports/material-stock?projectId=${towerA}`).expect(200);
      const row = res.body.rows.find((r: { material: string }) => r.material === 'PPC Cement');
      expect(row).toMatchObject({ received: 400, used: 300, stock: 35 });
      const planner = await as(owner.token).get(`${c}/reports/material-order-planner?projectId=${towerA}`).expect(200);
      expect(planner.body.rows.find((r: { material: string }) => r.material === 'PPC Cement')).toMatchObject({ estimated: 600, requested: 500, received: 400, toOrder: 200 });
    });
  });
});
