import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PermissionMatrix } from '@offsite/shared';
import { createWorld, day, type Person, type World } from './world.js';

/** Company Dashboard, Approvals and Finance: closed until an Admin ticks them for a role, then really open. */
describe('Company sections by role (e2e)', () => {
  let w: World;
  // Exercise full office permissions on a role that can hold them.
  let accountant: Person;
  let other: Person;
  let hiddenProject: string;
  const base: PermissionMatrix = { project: ['view', 'edit'], finance: ['create'] };
  const grant = (extra: PermissionMatrix) => w.admin.patch(`${w.c}/roles/${w.roles.accountant}`, { name: 'Accountant', permissions: { ...base, ...extra } }).expect(200);
  const s = () => w.as(accountant.token);
  const pages = ['accounts', 'transfers', 'transactions', 'transactions/export', 'overview', 'parties', 'my-petty-cash', 'payment-requests'];

  beforeAll(async () => {
    w = await createWorld('Access');
    [accountant, other] = [await w.invite(w.roles.accountant), await w.invite(w.roles.project_manager)];
    hiddenProject = (await w.made(`${w.c}/projects`, { name: 'Hidden Site' })).id;
    await w.rule('payment_request');
    await w.rule('transaction');
  });
  afterAll(() => w.app.close());

  it('stays closed with project finance alone, however much of it is ticked', async () => {
    await grant({ finance: ['view', 'create', 'edit', 'delete', 'approve'] });
    for (const path of pages) await s().get(`${w.c}/finance/${path}`).expect(403);
    for (const path of ['dashboard', 'approvals', 'approvals/count']) await s().get(`${w.c}/${path}`).expect(403);
    // The project's own list needs project finance.
    await s().get(`${w.p}/payment-requests`).expect(200);
    await grant({ finance: [] });
    for (const path of ['payment-requests', 'payment-requests/export', 'transactions']) await s().get(`${w.p}/${path}`).expect(403);
  });

  it('opens Finance to read with View, and nothing more', async () => {
    await grant({ companyFinance: ['view'] });
    const me = (await s().get('/auth/me').expect(200)).body.companies[0].role.permissions;
    expect(me).toMatchObject({ companyFinance: ['view'], finance: ['view', 'create'] });
    for (const path of pages) await s().get(`${w.c}/finance/${path}`).expect(200);
    await s().get(`${w.c}/finance/accounts/${w.accountId}/statement`).expect(200);
    await s().post(`${w.c}/finance/accounts`, { name: 'Till', type: 'cash' }).expect(403);
    await s().patch(`${w.c}/finance/accounts/${w.accountId}`, { name: 'Mine', type: 'bank' }).expect(403);
    await s().del(`${w.c}/finance/accounts/${w.accountId}`).expect(403);
    await s().post(`${w.c}/finance/transfers`, {}).expect(403);
    await s().post(`${w.c}/finance/transactions`, { type: 'expense', date: day(), amount: 300 }).expect(403);
    await s().post(`${w.c}/finance/payment-requests`, { amount: 100, purpose: 'Office', neededBy: day() }).expect(403);
    // Finance alone opens neither of the others.
    await s().get(`${w.c}/dashboard`).expect(403);
    await s().get(`${w.c}/approvals`).expect(403);
  });

  it('allows each action only when it is ticked, and lists only projects they can open', async () => {
    await grant({ companyFinance: ['create'] });
    const mine = (await s().post(`${w.c}/finance/transactions`, { type: 'expense', date: day(), amount: 300, notes: 'Office tea' }).expect(201)).body;
    expect(mine).toMatchObject({ project: null, approvalStatus: 'pending' });
    const hidden = await w.made(`${w.c}/finance/transactions`, { type: 'expense', date: day(), amount: 400, projectId: hiddenProject });
    const ids = (await s().get(`${w.c}/finance/transactions`).expect(200)).body.items.map((t: { id: string }) => t.id);
    expect(ids).toContain(mine.id);
    expect(ids).not.toContain(hidden.id);
    await s().post(`${w.c}/finance/transactions`, { type: 'expense', date: day(), amount: 5, projectId: hiddenProject }).expect(404);
    await s().del(`${w.c}/finance/transactions/${mine.id}`).expect(403);
    const till = (await s().post(`${w.c}/finance/accounts`, { name: 'Till', type: 'cash' }).expect(201)).body.id;
    await s().patch(`${w.c}/finance/accounts/${till}`, { name: 'Till 2', type: 'cash' }).expect(403);
    await grant({ companyFinance: ['edit', 'delete'] });
    await s().patch(`${w.c}/finance/accounts/${till}`, { name: 'Till 2', type: 'cash' }).expect(200);
    await s().del(`${w.c}/finance/accounts/${till}`).expect(204);
    await s().del(`${w.c}/finance/transactions/${mine.id}`).expect(204);
  });

  it('lets Approve decide payment requests they did not raise, and Edit pay them', async () => {
    const ask = async (token: string, projectId?: string) => (await w.as(token).post(`${w.c}/finance/payment-requests`, { amount: 900, purpose: 'Diesel', neededBy: day(), projectId }).expect(201)).body.id as string;
    await grant({ companyFinance: ['view', 'create'] });
    const early = await ask(other.token, w.projectId);
    expect((await w.decide('payment_request', early, 'approve', accountant.token)).status).toBe(403);

    await grant({ companyFinance: ['create', 'approve'], approvalInbox: ['view'] });
    const theirs = await ask(other.token, w.projectId);
    const hidden = await ask(w.owner.token, hiddenProject);
    const own = await ask(accountant.token);
    const inbox = (await s().get(`${w.c}/approvals`).expect(200)).body.map((r: { docId: string }) => r.docId);
    expect(inbox.sort((a: string, b: string) => a.localeCompare(b))).toEqual([early, theirs].sort((a, b) => a.localeCompare(b)));
    expect((await s().get(`${w.c}/approvals/count`).expect(200)).body.pending).toBe(2);
    await s().get(`${w.c}/approvals?view=all`).expect(403);
    expect((await s().get(`${w.c}/approvals?view=mine`).expect(200)).body.map((r: { docId: string }) => r.docId)).toContain(own);
    await s().get(`${w.c}/approvals/for/payment_request/${hidden}`).expect(404);

    const bell = (await s().get(`${w.c}/notifications`).expect(200)).body.items as { type: string; link: string | null }[];
    const asked = bell.filter((n) => n.type === 'approval_needed').map((n) => n.link);
    expect(asked).toEqual([`${w.c.replace('/companies', '/c')}/finance/payment-requests?open=${theirs}`]);

    expect((await w.decide('payment_request', own, 'approve', accountant.token)).status).toBe(403);
    expect((await w.decide('payment_request', theirs, 'approve', accountant.token)).body.status).toBe('approved');
    await s().post(`${w.c}/finance/payment-requests/${theirs}/pay`, { date: day(), accountId: w.accountId }).expect(403);
    await grant({ companyFinance: ['edit'] });
    expect((await s().post(`${w.c}/finance/payment-requests/${theirs}/pay`, { date: day(), accountId: w.accountId }).expect(200)).body.status).toBe('paid');
  });

  it('opens the Dashboard, with company balances only for company finance', async () => {
    await grant({ dashboard: ['view'] });
    expect((await s().get(`${w.c}/dashboard`).expect(200)).body).toMatchObject({ money: null, kpis: { cashAndBank: null, netCash: null } });
    await grant({ dashboard: ['view'], finance: ['view'] });
    const some = (await s().get(`${w.c}/dashboard`).expect(200)).body;
    expect(some.money).not.toBeNull();
    expect(some.kpis).toMatchObject({ cashAndBank: null, receivables: null, netCash: null });
    expect(some.activity.every((a: { link: string | null }) => !a.link?.includes('/finance/'))).toBe(true);
    await grant({ dashboard: ['view'], companyFinance: ['view'] });
    const all = (await s().get(`${w.c}/dashboard`).expect(200)).body;
    expect(all.kpis.cashAndBank).toBe((await w.admin.get(`${w.c}/dashboard`).expect(200)).body.kpis.cashAndBank);
  });

  it('adds the bank statement report with company finance', async () => {
    const keys = async () => ((await s().get(`${w.c}/reports`).expect(200)).body as { reports: { key: string }[] }[]).flatMap((g) => g.reports.map((r) => r.key));
    await grant({ reports: ['view'], finance: ['view'] });
    expect(await keys()).not.toContain('account-statement');
    await grant({ reports: ['view'], companyFinance: ['view'] });
    expect(await keys()).toEqual(expect.arrayContaining(['account-statement', 'payment-requests']));
  });

  it('closes again when the tick is removed, and cannot be handed out by someone without it', async () => {
    await grant({});
    for (const path of ['finance/accounts', 'dashboard', 'approvals']) await s().get(`${w.c}/${path}`).expect(403);
    await grant({ settings: ['view', 'edit'] });
    for (const permissions of [{ companyFinance: ['view'] }, { dashboard: ['view'] }, { approvalInbox: ['view'] }]) {
      await s().post(`${w.c}/roles`, { name: 'Sneaky', permissions }).expect(403);
    }
  });
});

describe('Supervisor Finance follows project assignments', () => {
  let w: World;
  let person: Person;
  let hidden: string;
  let hiddenParty: string;
  let hiddenTx: string;
  let mine: string;
  const s = () => w.as(person.token);
  const finance = () => w.c + '/finance';
  beforeAll(async () => {
    w = await createWorld('Supervisor Finance');
    person = await w.invite(w.roles.site_engineer);
    hidden = (await w.made(w.c + '/projects', { name: 'Hidden site' })).id;
    hiddenParty = (await w.made(w.c + '/parties', { type: 'vendor', name: 'Hidden vendor' })).id;
    const pay = (amount: number, projectId?: string, partyId = w.vendorId) =>
      w.made(finance() + '/transactions', { type: 'payment_out', partyId, accountId: w.accountId, amount, date: day(), projectId });
    mine = (await pay(100, w.projectId)).id;
    hiddenTx = (await pay(500, hidden)).id;
    await pay(800, hidden, hiddenParty);
    await pay(900);
    await w.rule('payment_request');
    for (const projectId of [w.projectId, hidden, null]) {
      await w.made(finance() + '/payment-requests', { amount: 50, purpose: 'Supplies', neededBy: day(), projectId });
    }
    await s().get(finance() + '/overview').expect(403);
    await w.admin.patch(w.c + '/roles/' + w.roles.site_engineer, {
      name: 'Supervisor',
      permissions: { project: ['view'], dashboard: ['view'], reports: ['view'], companyFinance: ['view', 'create', 'edit', 'delete', 'approve'] },
    }).expect(200);
  });
  afterAll(() => w.app.close());

  it('limits lists, totals, ledgers and statements to the same project, even for shared parties and accounts', async () => {
    const get = async (path: string) => (await s().get(finance() + path).expect(200)).body;
    expect((await get('/transactions')).items).toMatchObject([{ id: mine }]);
    expect((await get('/transactions?projectId=' + hidden)).items).toEqual([]);
    await s().get(finance() + '/transactions/' + hiddenTx).expect(404);
    await s().del(finance() + '/transactions/' + hiddenTx).expect(404);
    await s().post(finance() + '/transactions', { type: 'expense', date: day(), amount: 20 }).expect(403);
    await s().post(finance() + '/transactions', { type: 'expense', date: day(), amount: 20, projectId: hidden }).expect(404);
    expect(await get('/parties')).toMatchObject([{ id: w.vendorId, paid: 100, projectCount: 1 }]);
    expect(await get('/parties/' + w.vendorId + '/ledger')).toMatchObject({ balance: 100, entries: [{ id: mine }] });
    await s().get(finance() + '/parties/' + hiddenParty + '/ledger/export').expect(404);
    expect(await get('/accounts')).toMatchObject([{ openingBalance: 0, balance: -100, moneyOut: 100 }]);
    expect(await get('/accounts/' + w.accountId + '/statement')).toMatchObject({ openingBalance: 0, closingBalance: -100, entries: [{ id: mine }] });
    expect(await get('/overview')).toMatchObject({ bank: -100, receivables: 100, thisMonth: { moneyOut: 100 }, paymentRequests: { pendingAmount: 50 } });
    expect((await get('/payment-requests')).items).toMatchObject([{ project: { id: w.projectId } }]);
    expect((await s().get(w.c + '/dashboard').expect(200)).body.kpis.cashAndBank).toBeNull();
    const report = (await s().get(w.c + '/reports/account-statement?accountId=' + w.accountId).expect(200)).body;
    expect(report.totals).toMatchObject({ moneyOut: 100, balance: -100 });
    expect(JSON.stringify(report)).not.toContain('Hidden site');
    await s().post(finance() + '/accounts', { name: 'Company till', type: 'cash' }).expect(403);
    await s().post(finance() + '/payment-requests', { amount: 10, purpose: 'Office', neededBy: day() }).expect(403);
    expect((await w.admin.get(finance() + '/overview')).body.bank).toBe(997700);
  });

  it('preserves a project bill’s amount due without exposing the office payment', async () => {
    const url = finance() + '/transactions';
    const bill = await w.made(url, {
      projectId: w.projectId, type: 'purchase', date: day(), partyId: w.vendorId,
      items: [{ description: 'Cement', quantity: 1, rate: 300 }],
    });
    const office = await w.made(url, {
      type: 'payment_out', date: day(), partyId: w.vendorId, amount: 700,
      settlements: [{ billId: bill.id, amount: 200 }],
    });
    const detail = url + '/' + bill.id;
    expect((await s().get(detail).expect(200)).body.billPayment).toMatchObject({ balanceDue: 100, payments: [] });
    const choices = (await s().get(detail + '/settlements').expect(200)).body.payments;
    expect(choices.some((p: { id: string }) => p.id === office.id)).toBe(false);
    await s().put(detail + '/settlements', { settlements: [] }).expect(200);
    expect((await w.admin.get(detail)).body.billPayment.payments).toMatchObject([{ id: office.id, amount: 200 }]);
  });

  it('honours a hidden Transactions tab and revocation without another login', async () => {
    const url = w.c + '/members/' + person.memberId;
    await w.admin.patch(url, { allProjects: true, projectSections: { [w.projectId]: ['design'] } }).expect(200);
    await s().get(finance() + '/transactions/' + hiddenTx).expect(200);
    await s().get(finance() + '/transactions/' + mine).expect(404);
    await w.admin.patch(url, { allProjects: false, projectIds: [w.projectId] }).expect(200);
    await s().get(finance() + '/transactions/' + mine).expect(404);
    await s().post(finance() + '/transactions', { type: 'expense', date: day(), amount: 20, projectId: w.projectId }).expect(403);
    expect((await s().get(finance() + '/parties')).body).toEqual([]);
    await w.admin.patch(url, { projectSections: {}, projectIds: [] }).expect(200);
    expect((await s().get(finance() + '/transactions')).body.items).toEqual([]);
    expect((await s().get(finance() + '/overview')).body).toMatchObject({ bank: 0, receivables: 0, paymentRequests: { pendingAmount: 0 } });
  });
});
