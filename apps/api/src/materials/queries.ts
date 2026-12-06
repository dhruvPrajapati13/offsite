import type { PrismaService } from '../prisma/prisma.service.js';
import type { Tx } from './common.js';

const r3 = (n: number) => Math.round(n * 1000) / 1000;

/** Quantity received against each request line (received entries that are not deleted). */
export async function receivedByRequestLine(db: Tx, lineIds: string[]) {
  const map = new Map<string, number>();
  if (!lineIds.length) return map;
  const rows = await db.materialEntryLine.findMany({
    where: { requestLineId: { in: lineIds }, entry: { deletedAt: null, type: 'received' } },
    select: { requestLineId: true, quantity: true },
  });
  for (const r of rows) map.set(r.requestLineId!, r3((map.get(r.requestLineId!) ?? 0) + Number(r.quantity)));
  return map;
}

/** Transfers sent to a project that it hasn't received yet. */
export async function pendingTransfers(db: PrismaService, companyId: string, projectId: string) {
  const outs = await db.materialEntry.findMany({
    where: { companyId, toProjectId: projectId, type: 'transfer_out', deletedAt: null },
    include: { project: { select: { id: true, name: true } }, lines: { include: { material: { select: { id: true, name: true, unit: true } } }, orderBy: { sort: 'asc' } } },
    orderBy: { date: 'asc' },
  });
  if (!outs.length) return [];
  const received = await db.materialEntry.findMany({
    where: { sourceEntryId: { in: outs.map((o) => o.id) }, deletedAt: null },
    select: { sourceEntryId: true },
  });
  const done = new Set(received.map((r) => r.sourceEntryId));
  return outs.filter((o) => !done.has(o.id));
}

/** Approved request lines of a project with something still to receive. */
export async function openRequestLines(db: PrismaService, companyId: string, projectId: string) {
  const lines = await db.materialRequestLine.findMany({
    where: { request: { companyId, projectId, status: 'approved', deletedAt: null } },
    include: {
      request: { select: { id: true, number: true, date: true } },
      material: { select: { id: true, name: true, unit: true, deletedAt: true } },
    },
    orderBy: [{ request: { date: 'asc' } }, { sort: 'asc' }],
  });
  const received = await receivedByRequestLine(db, lines.map((l) => l.id));
  return lines
    .map((l) => ({ line: l, received: received.get(l.id) ?? 0, remaining: r3(Number(l.quantity) - (received.get(l.id) ?? 0)) }))
    .filter((x) => x.remaining > 0);
}

/** Names to show for entries: the party, the other project, or the task. */
export async function entryNames(
  db: PrismaService,
  entries: { partyId: string | null; toProjectId: string | null; taskId: string | null; sourceEntryId: string | null }[],
) {
  const ids = (k: 'partyId' | 'toProjectId' | 'taskId' | 'sourceEntryId') => [...new Set(entries.map((e) => e[k]).filter(Boolean))] as string[];
  const [parties, projects, tasks, sources] = await Promise.all([
    db.party.findMany({ where: { id: { in: ids('partyId') } }, select: { id: true, name: true } }),
    db.project.findMany({ where: { id: { in: ids('toProjectId') } }, select: { id: true, name: true } }),
    db.task.findMany({ where: { id: { in: ids('taskId') } }, select: { id: true, name: true } }),
    db.materialEntry.findMany({ where: { id: { in: ids('sourceEntryId') } }, select: { id: true, number: true, project: { select: { id: true, name: true } } } }),
  ]);
  return {
    party: new Map(parties.map((x) => [x.id, x])),
    project: new Map(projects.map((x) => [x.id, x])),
    task: new Map(tasks.map((x) => [x.id, x])),
    source: new Map(sources.map((x) => [x.id, x])),
  };
}

export type EntryNames = Awaited<ReturnType<typeof entryNames>>;

/** One line saying who/where an entry is about, e.g. the vendor, "To Tower B", the task. */
export function entryCounterpart(
  e: { type: string; partyId: string | null; toProjectId: string | null; taskId: string | null; sourceEntryId: string | null; equipment: string | null },
  names: EntryNames,
) {
  switch (e.type) {
    case 'received':
    case 'returned':
      return e.partyId ? names.party.get(e.partyId)?.name ?? null : null;
    case 'transfer_out':
      return e.toProjectId ? `To ${names.project.get(e.toProjectId)?.name ?? 'another project'}` : null;
    case 'transfer_in':
      return e.sourceEntryId ? `From ${names.source.get(e.sourceEntryId)?.project.name ?? 'another project'}` : null;
    default:
      return [e.taskId ? names.task.get(e.taskId)?.name : null, e.equipment].filter(Boolean).join(' · ') || null;
  }
}
