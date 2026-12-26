/**
 * Demo data for local development. Safe to re-run: it does nothing if the demo admin exists.
 * Sign in with admin@offsite.test / Admin@123
 */
import 'dotenv/config';
import * as argon2 from 'argon2';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma/client.js';
import { createCompanyWithOwner } from '../src/companies/company-setup.js';
import { seedSiteData } from './seed-site.js';
import { seedTeam } from './seed-team.js';
import { seedFinance } from './seed-finance.js';
import { seedPayroll } from './seed-payroll.js';
import { seedMaterials } from './seed-materials.js';
import { seedModules } from './seed-modules.js';

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL! }) });
const PASSWORD = 'Admin@123';

async function main() {
  if (!(await prisma.user.findUnique({ where: { email: 'admin@offsite.test' } }))) {
    await seedFoundation();
    console.log('Seeded demo company. Sign in with admin@offsite.test / Admin@123 (others: pm@, site@, accounts@, hr@offsite.test, same password).');
  } else {
    console.log('Demo company already present.');
  }
  const admin = await prisma.companyMember.findFirstOrThrow({ where: { user: { email: 'admin@offsite.test' }, company: { name: 'Sample Builders Pvt Ltd' } } });
  if (await seedSiteData(prisma, admin.companyId)) console.log('Added parties, transactions, tasks, labour attendance and drawings.');
  // Milestone 3, in dependency order: staff attendance and leave, then accounts, then payroll (which pays from an account).
  await seedTeam(prisma, admin.companyId);
  await seedFinance(prisma, admin.companyId);
  await seedPayroll(prisma, admin.companyId);
  if (await seedMaterials(prisma, admin.companyId)) console.log('Added the material library, estimates, requests and stock entries.');
  // Last, because these are entered through the API on top of everything above.
  if (await seedModules(prisma, admin.companyId, PASSWORD)) console.log('Added BOQ and bills, purchase orders, subcontracts, equipment, planning, to-dos and Finance.');
}

async function seedFoundation() {
  const passwordHash = await argon2.hash(PASSWORD);

  await prisma.$transaction(async (tx) => {
    const admin = await tx.user.create({ data: { name: 'Aarav Mehta', email: 'admin@offsite.test', passwordHash } });
    const { company } = await createCompanyWithOwner(tx, { name: 'Sample Builders Pvt Ltd', ownerUserId: admin.id });
    await tx.company.update({
      where: { id: company.id },
      data: {
        phone: '+91 98765 43210',
        email: 'office@samplebuilders.test',
        address: '4th Floor, Vijay Nagar, Indore, Madhya Pradesh 452010',
        gstin: '23ABCDE1234F1Z5',
        pan: 'ABCDE1234F',
      },
    });

    const roles = Object.fromEntries(
      (await tx.role.findMany({ where: { companyId: company.id } })).map((r) => [r.key!, r.id]),
    );
    const [indore, bhopal] = await Promise.all([
      tx.branch.create({ data: { companyId: company.id, name: 'Indore HQ', address: 'Vijay Nagar, Indore' } }),
      tx.branch.create({ data: { companyId: company.id, name: 'Bhopal', address: 'MP Nagar, Bhopal' } }),
    ]);
    const [opsDept, accountsDept, hrDept] = await Promise.all(
      ['Operations', 'Accounts', 'HR & Admin'].map((name) => tx.department.create({ data: { companyId: company.id, name } })),
    );

    const people = [
      { name: 'Priya Sharma', email: 'pm@offsite.test', role: 'project_manager', dept: opsDept.id },
      { name: 'Rohit Verma', email: 'site@offsite.test', role: 'site_engineer', dept: opsDept.id },
      { name: 'Neha Gupta', email: 'accounts@offsite.test', role: 'accountant', dept: accountsDept.id, all: true },
      { name: 'Kavita Joshi', email: 'hr@offsite.test', role: 'hr', dept: hrDept.id, all: true },
    ];
    const members: Record<string, string> = {};
    for (const p of people) {
      const u = await tx.user.create({ data: { name: p.name, email: p.email, passwordHash } });
      const m = await tx.companyMember.create({
        data: { companyId: company.id, userId: u.id, roleId: roles[p.role], departmentId: p.dept, allProjects: !!p.all },
      });
      members[p.email] = m.id;
    }

    const projects = [
      { name: 'Green Valley Residency', code: 'GVR-01', clientName: 'Green Valley Developers', city: 'Indore', category: 'residential', stage: 'construction', progress: 42.5, budget: 48500000, branch: indore.id, start: '2026-03-01', end: '2027-08-31', lat: 22.7533, lng: 75.8937 },
      { name: 'Skyline Commercial Tower', code: 'SCT-02', clientName: 'Skyline Realty', city: 'Indore', category: 'commercial', stage: 'construction', progress: 18.2, budget: 126000000, branch: indore.id, start: '2026-06-15', end: '2028-03-31', lat: 22.7196, lng: 75.8577 },
      { name: 'Lakeview Villas', code: 'LV-03', clientName: 'Mr. Anil Kapoor', city: 'Bhopal', category: 'residential', stage: 'finishing', progress: 81, budget: 23500000, branch: bhopal.id, start: '2025-11-01', end: '2026-12-31', lat: 23.2599, lng: 77.4126 },
      { name: 'Pithampur Warehouse', code: 'PW-04', clientName: 'Malwa Logistics', city: 'Pithampur', category: 'industrial', stage: 'design', progress: 5, budget: 61000000, branch: indore.id, start: '2026-10-01', end: '2027-09-30', lat: 22.6136, lng: 75.6797 },
      { name: 'City Hospital Interiors', code: 'CHI-05', clientName: 'City Care Hospital', city: 'Bhopal', category: 'interior', stage: 'construction', progress: 57.3, budget: 9800000, branch: bhopal.id, start: '2026-05-10', end: '2027-01-31', lat: 23.2332, lng: 77.4343 },
      { name: 'Ring Road Flyover Package 2', code: 'RRF-06', clientName: 'MPRDC', city: 'Indore', category: 'infrastructure', stage: 'planning', progress: 0, budget: 342000000, branch: indore.id, start: '2027-01-15', end: '2029-06-30', lat: 22.7445, lng: 75.9070 },
      { name: 'Sunrise Row Houses', code: 'SRH-07', clientName: 'Sunrise Homes', city: 'Dewas', category: 'residential', stage: 'handover', progress: 100, budget: 17500000, branch: indore.id, start: '2025-02-01', end: '2026-07-31', lat: 22.9676, lng: 76.0534, status: 'completed' as const },
      { name: 'Tech Park Phase 1', code: 'TP-08', clientName: 'Crystal IT Park', city: 'Indore', category: 'commercial', stage: 'construction', progress: 33.9, budget: 89000000, branch: indore.id, start: '2026-01-20', end: '2027-12-31', lat: 22.6857, lng: 75.8732, status: 'on_hold' as const },
    ];
    const palette = ['#4F46E5', '#0D9488', '#D97706', '#DB2777', '#2563EB', '#7C3AED', '#059669', '#DC2626'];
    const adminMember = await tx.companyMember.findFirstOrThrow({ where: { companyId: company.id, userId: admin.id } });
    for (const [i, p] of projects.entries()) {
      const project = await tx.project.create({
        data: {
          companyId: company.id,
          branchId: p.branch,
          name: p.name,
          code: p.code,
          clientName: p.clientName,
          city: p.city,
          address: `${p.city}, Madhya Pradesh`,
          latitude: p.lat,
          longitude: p.lng,
          siteRadiusM: 200,
          category: p.category,
          stage: p.stage,
          status: p.status ?? 'ongoing',
          progress: p.progress,
          estimatedBudget: p.budget,
          startDate: new Date(p.start),
          endDate: new Date(p.end),
          color: palette[i % palette.length],
          createdById: admin.id,
        },
      });
      const team = [adminMember.id, members['pm@offsite.test']];
      if (i < 2) team.push(members['site@offsite.test']); // site engineer works on two projects only
      await tx.projectMember.createMany({ data: team.map((memberId) => ({ projectId: project.id, memberId })) });
      for (const name of ['Drawings', 'Contracts', 'Site photos']) {
        await tx.folder.create({ data: { companyId: company.id, projectId: project.id, name, createdById: admin.id } });
      }
    }
  });
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
