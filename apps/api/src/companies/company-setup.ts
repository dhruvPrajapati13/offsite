import { SYSTEM_ROLES } from '@offsite/shared';
import type { Prisma } from '../generated/prisma/client.js';

export const DEFAULT_UNITS: [string, string][] = [
  ['Cubic metre', 'cum'],
  ['Square metre', 'sqm'],
  ['Square feet', 'sqft'],
  ['Running metre', 'rmt'],
  ['Kilogram', 'kg'],
  ['Tonne', 'tonne'],
  ['Bags', 'bags'],
  ['Numbers', 'nos'],
  ['Litre', 'ltr'],
  ['Lump sum', 'LS'],
];

export const DEFAULT_COST_CODES: [string, string][] = [
  ['CC-01', 'Civil work'],
  ['CC-02', 'Structural steel'],
  ['CC-03', 'Electrical'],
  ['CC-04', 'Plumbing'],
  ['CC-05', 'Finishing'],
  ['CC-06', 'Labour'],
  ['CC-07', 'Site overheads'],
  ['CC-08', 'Transport'],
];

/**
 * Creates a company with its system roles and starter masters, and makes `ownerUserId` its Admin.
 * Run inside a transaction.
 */
export async function createCompanyWithOwner(
  tx: Prisma.TransactionClient,
  params: { name: string; ownerUserId: string },
) {
  const company = await tx.company.create({ data: { name: params.name } });
  let adminRoleId = '';
  let hrRoleId = '';
  for (const r of SYSTEM_ROLES) {
    const role = await tx.role.create({
      data: {
        companyId: company.id,
        key: r.key,
        name: r.name,
        isAdmin: !!r.isAdmin,
        isSystem: true,
        permissions: r.permissions,
      },
    });
    if (r.isAdmin) adminRoleId = role.id;
    if (r.key === 'hr') hrRoleId = role.id;
  }
  // Common leave types so staff can apply from day one; editable in Team Schedule › Setup.
  await tx.leaveType.createMany({
    data: [
      { companyId: company.id, name: 'Casual leave', code: 'CL', yearlyQuota: 12, paid: true },
      { companyId: company.id, name: 'Sick leave', code: 'SL', yearlyQuota: 7, paid: true },
      { companyId: company.id, name: 'Loss of pay', code: 'LOP', yearlyQuota: 0, paid: false },
    ],
  });
  // Leave needs someone's OK by default: HR approves (Admins can always approve). Editable in Settings.
  await tx.approvalRule.create({
    data: { companyId: company.id, docType: 'leave_request', name: 'Leave applications', levels: { create: { level: 1, roleId: hrRoleId } } },
  });
  await tx.unit.createMany({
    data: DEFAULT_UNITS.map(([name, symbol]) => ({ companyId: company.id, name, symbol })),
  });
  await tx.costCode.createMany({
    data: DEFAULT_COST_CODES.map(([code, name]) => ({ companyId: company.id, code, name })),
  });
  const member = await tx.companyMember.create({
    data: { companyId: company.id, userId: params.ownerUserId, roleId: adminRoleId, allProjects: true },
  });
  return { company, member };
}
