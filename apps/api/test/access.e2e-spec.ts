import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PermissionMatrix } from '@offsite/shared';
import { createWorld, day, type Person, type World } from './world.js';

/** Company Dashboard, Approvals and Finance: closed until an Admin ticks them for a role, then really open. */
describe('Company sections by role (e2e)', () => {
  let w: World;
  let sup: Person;
  let other: Person;
  let hiddenProject: string;
  const base: PermissionMatrix = { project: ['view', 'edit'], finance: ['create'] };
  const grant = (extra: PermissionMatrix) => w.admin.patch(`${w.c}/roles/${w.roles.site_engineer}`, { name: 'Supervisor', permissions: { ...base, ...extra } }).expect(200);
  const s = () => w.as(sup.token);
  const pages = ['accounts', 'transfers', 'transactions', 'transactions/export', 'overview', 'parties', 'my-petty-cash', 'payment-requests'];

  beforeAll(async () => {
    w = await createWorld('Access');
    [sup, other] = [await w.invite(w.roles.site_engineer), await w.invite(w.roles.project_manager)];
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
    expect((await w.decide('payment_request', early, 'approve', sup.token)).status).toBe(403);

    await grant({ companyFinance: ['create', 'approve'], approvalInbox: ['view'] });
    const theirs = await ask(other.token, w.projectId);
    const hidden = await ask(w.owner.token, hiddenProject);
    const own = await ask(sup.token);
    const inbox = (await s().get(`${w.c}/approvals`).expect(200)).body.map((r: { docId: string }) => r.docId);
    expect(inbox.sort((a: string, b: string) => a.localeCompare(b))).toEqual([early, theirs].sort((a, b) => a.localeCompare(b)));
    expect((await s().get(`${w.c}/approvals/count`).expect(200)).body.pending).toBe(2);
    await s().get(`${w.c}/approvals?view=all`).expect(403);
    expect((await s().get(`${w.c}/approvals?view=mine`).expect(200)).body.map((r: { docId: string }) => r.docId)).toContain(own);
    await s().get(`${w.c}/approvals/for/payment_request/${hidden}`).expect(404);

    const bell = (await s().get(`${w.c}/notifications`).expect(200)).body.items as { type: string; link: string | null }[];
    const asked = bell.filter((n) => n.type === 'approval_needed').map((n) => n.link);
    expect(asked).toEqual([`${w.c.replace('/companies', '/c')}/finance/payment-requests?open=${theirs}`]);

    expect((await w.decide('payment_request', own, 'approve', sup.token)).status).toBe(403);
    expect((await w.decide('payment_request', theirs, 'approve', sup.token)).body.status).toBe('approved');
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
