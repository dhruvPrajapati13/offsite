/**
 * Material section demo data: a material library, estimates on the first demo project, a request that was
 * approved and part-received, one waiting for approval, a used entry against a task and an unbilled receipt.
 * Runs once per company (skipped if it already has material categories).
 */
import type { PrismaClient } from '../src/generated/prisma/client.js';

const DAY = 86_400_000;
function day(n: number) {
  const now = new Date();
  return new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) + n * DAY);
}

const LIBRARY: Record<string, [name: string, unit: string, hsn: string][]> = {
  'Blocks & Masonry': [
    ['AAC Block 600x200x200', 'cum', '6810'],
    ['AAC Block 600x200x100', 'cum', '6810'],
    ['AAC Block Adhesive', 'bags', '3214'],
  ],
  'Cement & Concrete': [
    ['OPC 53 Cement', 'bags', '2523'],
    ['PPC Cement', 'bags', '2523'],
    ['RMC M25', 'cum', '3824'],
  ],
  Steel: [
    ['TMT Bar Fe550D 12mm', 'MT', '7214'],
    ['Binding Wire', 'kg', '7217'],
  ],
  'Sand & Aggregates': [
    ['River Sand', 'cum', '2505'],
    ['Aggregate 20mm', 'cum', '2517'],
  ],
};

export async function seedMaterials(prisma: PrismaClient, companyId: string) {
  if (await prisma.materialCategory.count({ where: { companyId } })) return false;
  const project = await prisma.project.findFirst({ where: { companyId }, orderBy: { createdAt: 'asc' } });
  if (!project) return false;
  const admin = await prisma.companyMember.findFirstOrThrow({ where: { companyId, role: { key: 'admin' } } });
  const site = await prisma.companyMember.findFirst({ where: { companyId, user: { email: 'site@offsite.test' } } });
  const requester = site?.userId ?? admin.userId;

  const m: Record<string, string> = {};
  for (const [category, items] of Object.entries(LIBRARY)) {
    const c = await prisma.materialCategory.create({ data: { companyId, name: category } });
    for (const [name, unit, hsnCode] of items) {
      m[name] = (await prisma.material.create({ data: { companyId, categoryId: c.id, name, unit, hsnCode, createdById: admin.userId } })).id;
    }
  }

  const estimates: [string, number][] = [
    ['PPC Cement', 600],
    ['OPC 53 Cement', 400],
    ['TMT Bar Fe550D 12mm', 45],
    ['AAC Block 600x200x200', 350],
    ['River Sand', 120],
    ['Binding Wire', 500],
  ];
  await prisma.projectMaterial.createMany({ data: estimates.map(([name, qty]) => ({ projectId: project.id, materialId: m[name], estimatedQty: qty })) });

  const vendor = (name: string) => prisma.party.findFirst({ where: { companyId, name } });
  const cement = await vendor('Shree Cement Traders');
  const steel = await vendor('Malwa Steel & Hardware');

  // MR-1: approved, part received (GRN-1, billed later in the demo flow).
  const mr1 = await prisma.materialRequest.create({
    data: {
      companyId,
      projectId: project.id,
      number: 'MR-1',
      date: day(-6),
      notes: 'For 3rd floor slab',
      status: 'approved',
      createdById: requester,
      decidedById: admin.id,
      decidedAt: day(-5),
      decisionComment: 'OK, order from Shree Cement',
      lines: {
        create: [
          { materialId: m['PPC Cement'], quantity: 300, sort: 0, orderedAt: day(-5), orderedPartyId: cement?.id },
          { materialId: m['TMT Bar Fe550D 12mm'], quantity: 6, sort: 1 },
        ],
      },
    },
    include: { lines: { orderBy: { sort: 'asc' } } },
  });
  // MR-2: waiting for approval.
  await prisma.materialRequest.create({
    data: {
      companyId,
      projectId: project.id,
      number: 'MR-2',
      date: day(-1),
      createdById: requester,
      lines: { create: [{ materialId: m['AAC Block 600x200x200'], quantity: 40, sort: 0 }] },
    },
  });

  await prisma.materialEntry.create({
    data: {
      companyId,
      projectId: project.id,
      type: 'received',
      number: 'GRN-1',
      date: day(-4),
      partyId: cement?.id ?? null,
      deliveryChallan: 'DC-4410',
      vehicleNo: 'MP09 GH 2231',
      createdById: requester,
      lines: { create: [{ materialId: m['PPC Cement'], quantity: 200, requestLineId: mr1.lines[0].id, sort: 0 }] },
    },
  });
  await prisma.materialEntry.create({
    data: {
      companyId,
      projectId: project.id,
      type: 'received',
      number: 'GRN-2',
      date: day(-3),
      partyId: steel?.id ?? null,
      deliveryChallan: 'MS/889',
      createdById: requester,
      lines: {
        create: [
          { materialId: m['Binding Wire'], quantity: 120, sort: 0 },
          { materialId: m['TMT Bar Fe550D 12mm'], quantity: 4.5, requestLineId: mr1.lines[1].id, sort: 1 },
        ],
      },
    },
  });

  const task = await prisma.task.findFirst({ where: { projectId: project.id, deletedAt: null, children: { none: {} } }, orderBy: { sort: 'asc' } });
  await prisma.materialEntry.create({
    data: {
      companyId,
      projectId: project.id,
      type: 'used',
      date: day(-2),
      taskId: task?.id ?? null,
      equipment: 'Concrete mixer 1',
      createdById: requester,
      lines: {
        create: [
          { materialId: m['PPC Cement'], quantity: 140, sort: 0 },
          { materialId: m['Binding Wire'], quantity: 35, sort: 1 },
        ],
      },
    },
  });
  await prisma.materialEntry.create({
    data: {
      companyId,
      projectId: project.id,
      type: 'wastage',
      date: day(-1),
      notes: 'Bags torn in rain',
      createdById: requester,
      lines: { create: [{ materialId: m['PPC Cement'], quantity: 4, sort: 0 }] },
    },
  });
  // Claimed as the API would, so the next request and receipt carry on from here.
  await prisma.documentNumber.createMany({
    data: [['MR', 'MR-1'], ['MR', 'MR-2'], ['GRN', 'GRN-1'], ['GRN', 'GRN-2']].map(([series, number]) => ({ companyId, series, key: number.toLowerCase(), number })),
    skipDuplicates: true,
  });
  return true;
}
