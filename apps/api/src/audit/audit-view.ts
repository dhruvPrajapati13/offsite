import type { PrismaService } from '../prisma/prisma.service.js';
import type { Prisma } from '../generated/prisma/client.js';

type Row = Prisma.AuditLogGetPayload<object>;
type Values = Record<string, unknown>;

const obj = (v: unknown): Values => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Values) : {});
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Columns holding another record's id, and where its name is. */
const REFERENCES: Record<string, 'party' | 'project' | 'account' | 'role' | 'costCode' | 'material' | 'materialCategory' | 'branch' | 'department' | 'task' | 'equipment' | 'member'> = {
  partyId: 'party', chargedToPartyId: 'party', orderedPartyId: 'party', vendorId: 'party', contractorId: 'party', clientId: 'party',
  projectId: 'project', toProjectId: 'project', fromProjectId: 'project',
  accountId: 'account', fromAccountId: 'account', toAccountId: 'account',
  roleId: 'role', costCodeId: 'costCode', materialId: 'material', categoryId: 'materialCategory',
  branchId: 'branch', departmentId: 'department', parentId: 'task', dependsOnId: 'task', taskId: 'task',
  groupId: 'costCode',
  equipmentId: 'equipment', fuelMaterialId: 'material',
  assigneeId: 'member', memberId: 'member', approverId: 'member',
};
/** Say nothing to a reader. */
const HIDDEN = new Set(['deletedAt', 'attachmentIds', 'aadhaarFileIds', 'panFileIds', 'settlements', 'sort', 'items', 'lines', 'extras', 'permissions', 'entries', 'levels', 'transactionId', 'logoFileId', 'signatureFileId', 'stampFileId', 'decidedById', 'approvedById', 'boqId', 'boqItemId', 'milestoneIds', 'invoiceId', 'agreedById', 'rows', 'workOrderId', 'workItemId', 'requestLineId', 'orderLineId', 'billId', 'itemId', 'orderId', 'dependencies', 'resources', 'repeat', 'seriesId', 'typeId', 'completedById']);

/** Names for every id that appears in the entries. */
export async function referenceNames(prisma: PrismaService, rows: Row[]) {
  const wanted = new Map<string, Set<string>>();
  for (const r of rows) {
    for (const values of [obj(r.changes), obj(r.before), obj(r.after)]) {
      for (const [k, v] of Object.entries(values)) {
        const model = REFERENCES[k];
        if (model && typeof v === 'string' && UUID.test(v)) wanted.set(model, (wanted.get(model) ?? new Set()).add(v));
      }
    }
  }
  const names = new Map<string, string>();
  await Promise.all(
    [...wanted].map(async ([model, ids]) => {
      const where = { id: { in: [...ids] } };
      if (model === 'member') {
        for (const m of await prisma.companyMember.findMany({ where, select: { id: true, user: { select: { name: true } } } })) names.set(m.id, m.user.name);
        return;
      }
      const found = await (prisma[model as 'party'] as unknown as { findMany(a: object): Promise<{ id: string; name: string }[]> }).findMany({ where, select: { id: true, name: true } });
      for (const f of found) names.set(f.id, f.name);
    }),
  );
  return names;
}

const label = (key: string) => {
  const words = key.replace(/Id$/, '').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase();
  const special: Record<string, string> = { gstin: 'GSTIN', pan: 'PAN', ifsc: 'IFSC', iban: 'IBAN', 'upi id': 'UPI ID', upi: 'UPI ID', boq: 'BOQ', cgst: 'CGST', sgst: 'SGST', igst: 'IGST', 'gst rate': 'GST rate', aadhaar: 'Aadhaar' };
  return special[words] ?? words.charAt(0).toUpperCase() + words.slice(1);
};

function show(value: unknown, names: Map<string, string>): string | null {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (typeof value === 'string') {
    if (UUID.test(value)) return names.get(value) ?? '(removed)';
    const day = /^(\d{4}-\d{2}-\d{2})T00:00:00\.000Z$/.exec(value);
    if (day) return day[1];
    return value.length > 200 ? `${value.slice(0, 200)}…` : value.replace(/_/g, (m, i: number, s: string) => (/^[a-z_]+$/.test(s) ? ' ' : m));
  }
  if (typeof value === 'number') return String(value);
  if (Array.isArray(value)) return value.every((v) => typeof v !== 'object') ? value.map((v) => show(v, names)).join(', ') || null : `${value.length} item${value.length === 1 ? '' : 's'}`;
  return null;
}

export function auditFields(r: Row, names: Map<string, string>) {
  const before = obj(r.before);
  const after = obj(r.after);
  // An edit: what changed. Otherwise what was sent, or what a deleted record held.
  const keys = r.after ? Object.keys(after) : r.before ? Object.keys(before) : Object.keys(obj(r.changes));
  const sent = obj(r.changes);
  return keys
    .filter((k) => !HIDDEN.has(k))
    .map((k) => ({ label: label(k), from: r.before ? show(before[k], names) : null, to: r.after ? show(after[k], names) : r.before ? null : show(sent[k], names) }))
    .filter((f) => f.from !== f.to)
    .slice(0, 30);
}

export function auditTitle(r: Row, names: Map<string, string>) {
  for (const v of [obj(r.after), obj(r.before), obj(r.changes)]) {
    for (const k of ['name', 'title', 'number', 'reference', 'purpose', 'email']) if (typeof v[k] === 'string' && v[k]) return v[k];
    for (const k of ['partyId', 'memberId', 'materialId']) if (typeof v[k] === 'string' && names.has(v[k])) return names.get(v[k])!;
  }
  return null;
}
