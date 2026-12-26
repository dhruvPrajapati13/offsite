/**
 * Milestone 3 demo data for Finance: bank and cash accounts (and which account each seeded payment used),
 * a transfer, an office rent expense, and payment requests in each state. Runs once (skipped if accounts exist).
 */
import { computeTransactionTotals } from '@offsite/shared';
import type { PrismaClient } from '../src/generated/prisma/client.js';

const DAY = 86_400_000;
function day(n: number) {
  const now = new Date();
  return new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) + n * DAY);
}

export async function seedFinance(prisma: PrismaClient, companyId: string) {
  if (await prisma.account.count({ where: { companyId } })) return false;

  const member = (email: string) => prisma.companyMember.findFirstOrThrow({ where: { companyId, user: { email } }, include: { user: true } });
  const admin = await member('admin@offsite.test');
  const site = await member('site@offsite.test');
  const accounts = await member('accounts@offsite.test');
  const adminRole = await prisma.role.findFirstOrThrow({ where: { companyId, key: 'admin' } });
  const project = await prisma.project.findFirstOrThrow({ where: { companyId }, orderBy: { createdAt: 'asc' } });
  const costCode = async (code: string) => (await prisma.costCode.findFirst({ where: { companyId, code } }))?.id ?? null;

  const bank = await prisma.account.create({
    data: { companyId, name: 'HDFC Current A/c', type: 'bank', bankName: 'HDFC Bank', accountNumber: '50200012345678', ifsc: 'HDFC0001234', holderName: 'Demo Constructions', bankAddress: 'MG Road, Indore', upiId: 'accounts@hdfcbank', overdraftLimit: 500000, openingBalance: 3500000 },
  });
  const cash = await prisma.account.create({ data: { companyId, name: 'Site cash', type: 'cash', openingBalance: 50000 } });

  // Earlier seeded payments and expenses: cash ones from the cash box, the rest through the bank.
  await prisma.transaction.updateMany({
    where: { companyId, accountId: null, type: { in: ['payment_in', 'payment_out', 'expense'] }, paymentMode: 'cash' },
    data: { accountId: cash.id },
  });
  await prisma.transaction.updateMany({
    where: { companyId, accountId: null, type: { in: ['payment_in', 'payment_out', 'expense'] } },
    data: { accountId: bank.id },
  });

  await prisma.accountTransfer.create({
    data: { companyId, fromAccountId: bank.id, toAccountId: cash.id, amount: 100000, date: day(-20), reference: 'Self cheque 000245', notes: 'Cash for site petty expenses', createdById: accounts.userId },
  });

  // Office rent: a company-level expense, not tied to a project.
  const rent = computeTransactionTotals({ type: 'expense', amount: 85000, gstRate: 18 });
  await prisma.transaction.create({
    data: {
      companyId,
      projectId: null,
      type: 'expense',
      date: day(-3),
      costCodeId: await costCode('CC-07'),
      accountId: bank.id,
      paymentMode: 'bank_transfer',
      reference: 'NEFT 7781',
      notes: 'Office rent, Vijay Nagar',
      gstRate: 18,
      subtotal: rent.subtotal,
      cgst: rent.cgst,
      sgst: rent.sgst,
      total: rent.total,
      createdById: accounts.userId,
    },
  });

  // Claimed as the API would, so the next request carries on from here.
  let requests = 0;
  const requestNumber = async () => {
    const number = `PR-${++requests}`;
    await prisma.documentNumber.create({ data: { companyId, series: 'PR', key: number.toLowerCase(), number } });
    return number;
  };

  // Payment requests from site go to the Admin.
  const rule = await prisma.approvalRule.create({
    data: { companyId, docType: 'payment_request', name: 'Site payment requests', levels: { create: { level: 1, roleId: adminRole.id } } },
  });
  const vendor = await prisma.party.findFirst({ where: { companyId, name: 'Narmada Sand Suppliers' } });
  const electrician = await prisma.party.findFirst({ where: { companyId, name: 'Sai Electricals' } });

  const pending = await prisma.paymentRequest.create({
    data: {
      companyId,
      number: await requestNumber(),
      projectId: project.id,
      partyId: vendor?.id ?? null,
      costCodeId: await costCode('CC-01'),
      amount: 45000,
      purpose: 'Advance for 25 cum river sand',
      neededBy: day(2),
      requestedById: site.id,
      createdAt: new Date(Date.now() - 2 * 3600_000),
    },
  });
  await prisma.approvalRequest.create({
    data: {
      companyId,
      docType: 'payment_request',
      docId: pending.id,
      projectId: project.id,
      title: 'Payment request ₹45,000.00 · Advance for 25 cum river sand',
      amount: 45000,
      ruleId: rule.id,
      levels: [{ level: 1, roleId: adminRole.id, memberId: null, label: adminRole.name }],
      link: `/c/${companyId}/finance/payment-requests?open=${pending.id}`,
      requestedById: site.id,
      actions: { create: { level: 0, action: 'submit', memberId: site.id } },
    },
  });
  await prisma.notification.create({
    data: {
      companyId,
      memberId: admin.id,
      type: 'approval_needed',
      title: 'Approval needed: Payment request ₹45,000.00 · Advance for 25 cum river sand',
      body: `Level 1 · ${adminRole.name}`,
      link: `/c/${companyId}/approvals`,
    },
  });

  const approved = await prisma.paymentRequest.create({
    data: {
      companyId,
      number: await requestNumber(),
      projectId: project.id,
      partyId: electrician?.id ?? null,
      costCodeId: await costCode('CC-03'),
      amount: 22000,
      purpose: 'Cables and DBs for temporary site power',
      neededBy: day(1),
      status: 'approved',
      requestedById: site.id,
    },
  });
  await prisma.approvalRequest.create({
    data: {
      companyId,
      docType: 'payment_request',
      docId: approved.id,
      projectId: project.id,
      title: 'Payment request ₹22,000.00 · Cables and DBs for temporary site power',
      amount: 22000,
      ruleId: rule.id,
      levels: [{ level: 1, roleId: adminRole.id, memberId: null, label: adminRole.name }],
      link: `/c/${companyId}/finance/payment-requests?open=${approved.id}`,
      status: 'approved',
      decidedAt: day(-1),
      requestedById: site.id,
      actions: {
        create: [
          { level: 0, action: 'submit', memberId: site.id },
          { level: 1, action: 'approve', memberId: admin.id, comment: 'Needed before slab work' },
        ],
      },
    },
  });

  // A paid one: its payment out is already in the transactions.
  const paidTx = await prisma.transaction.create({
    data: {
      companyId,
      projectId: project.id,
      type: 'expense',
      date: day(-5),
      costCodeId: await costCode('CC-07'),
      accountId: cash.id,
      paymentMode: 'cash',
      notes: 'Drinking water cans and first-aid kit',
      subtotal: 6500,
      total: 6500,
      createdById: accounts.userId,
    },
  });
  await prisma.paymentRequest.create({
    data: {
      companyId,
      number: await requestNumber(),
      projectId: project.id,
      costCodeId: await costCode('CC-07'),
      amount: 6500,
      purpose: 'Drinking water cans and first-aid kit',
      neededBy: day(-5),
      status: 'paid',
      paidAt: day(-5),
      transactionId: paidTx.id,
      requestedById: site.id,
      createdAt: day(-6),
    },
  });
  return true;
}
