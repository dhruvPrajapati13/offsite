import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import type { z } from 'zod';
import {
  mileage,
  round2,
  transactionLabel,
  type EquipmentAlert,
  type EquipmentBody,
  type EquipmentDetail,
  type equipmentDocumentSchema,
  type EquipmentMeasure,
  type equipmentMoveSchema,
  type EquipmentReadingBody,
  type EquipmentRow,
  type equipmentServiceSchema,
  type RentPeriod,
  type TransactionKind,
} from '@offsite/shared';
import { isoDate, num } from '../common/assert.js';
import { AuditService } from '../common/audit.service.js';
import { lockKey } from '../common/locks.js';
import { userNames } from '../common/names.js';
import { excludedProjects, getAccessibleProject, sectionMember } from '../common/project-access.js';
import { hasPermission, projectAccessWhere, type MemberContext } from '../common/request-context.js';
import { todayDate } from '../common/today.js';
import { claimVersion } from '../common/unit-of-work.js';
import { WorkflowService } from '../common/workflow.service.js';
import { AttachmentsService } from '../files/attachments.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import { fieldError, fmtQty } from '../materials/common.js';
import { PrismaService } from '../prisma/prisma.service.js';

const INCLUDE = {
  project: { select: { id: true, name: true } },
  vendor: { select: { id: true, name: true } },
  fuel: { select: { id: true, name: true, unit: true } },
  documents: { orderBy: { createdAt: 'asc' } },
  readings: { orderBy: [{ date: 'desc' }, { createdAt: 'desc' }], take: 1 },
} satisfies Prisma.EquipmentInclude;
type Row = Prisma.EquipmentGetPayload<{ include: typeof INCLUDE }>;

const dayText = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const DAY = 86_400_000;
/** Days ahead that a service or a document's expiry is warned about. */
const WARN_DAYS = 15;
/** How close to the service reading counts as soon, as a share of it. */
const WARN_SHARE = 0.05;

/** The company's machines: where each is, what it ran, its fuel, papers, service and cost. */
@Injectable()
export class EquipmentService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly attachments: AttachmentsService,
    private readonly audit: AuditService,
    private readonly workflow: WorkflowService,
  ) {}

  /** Machines on projects the member can open, and those not on any project. */
  private scope(member: MemberContext): Prisma.EquipmentWhereInput {
    const hidden = excludedProjects(member, 'equipment');
    return { companyId: member.companyId, deletedAt: null, OR: [
      { projectId: null }, { project: { ...projectAccessWhere(member), id: { notIn: hidden } } },
    ] };
  }

  async list(member: MemberContext, q: { projectId?: string; active?: boolean }): Promise<EquipmentRow[]> {
    const rows = await this.prisma.equipment.findMany({
      where: { AND: [this.scope(member), { ...(q.projectId ? { projectId: q.projectId } : {}), ...(q.active === undefined ? {} : { active: q.active }) }] },
      include: INCLUDE,
      orderBy: [{ active: 'desc' }, { name: 'asc' }],
    });
    return rows.map((r) => this.row(r));
  }

  private row(e: Row): EquipmentRow {
    const last = e.readings[0];
    return {
      id: e.id,
      version: e.version,
      name: e.name,
      code: e.code,
      category: e.category,
      make: e.make,
      model: e.model,
      measure: e.measure as EquipmentMeasure,
      unit: e.unit,
      ownership: e.ownership as 'owned' | 'rented',
      vendor: e.vendor,
      project: e.project,
      active: e.active,
      lastReading: last ? { date: isoDate(last.date)!, closing: num(last.closing), quantity: Number(last.quantity) } : null,
      alerts: e.active ? this.alerts(e) : [],
    };
  }

  private alerts(e: Row): EquipmentAlert[] {
    const today = todayDate().getTime();
    const out: EquipmentAlert[] = [];
    const soon = (d: Date | null) => !!d && d.getTime() - today <= WARN_DAYS * DAY;
    const reading = num(e.readings[0]?.closing ?? null);
    const due = num(e.serviceReading);
    if (due !== null && reading !== null && reading >= due * (1 - WARN_SHARE)) {
      out.push({ kind: 'service', overdue: reading >= due, text: reading >= due ? `Service was due at ${fmtQty(due)} ${e.unit}` : `Service due at ${fmtQty(due)} ${e.unit}, ${fmtQty(round2(due - reading))} left` });
    } else if (soon(e.serviceDate)) {
      const late = e.serviceDate!.getTime() < today;
      out.push({ kind: 'service', overdue: late, text: `Service ${late ? 'was due' : 'due'} on ${dayText.format(e.serviceDate!)}` });
    }
    for (const d of e.documents) {
      if (!soon(d.expiresOn)) continue;
      const late = d.expiresOn!.getTime() < today;
      out.push({ kind: 'document', overdue: late, text: `${d.name} ${late ? 'expired' : 'expires'} on ${dayText.format(d.expiresOn!)}` });
    }
    return out;
  }

  async detail(member: MemberContext, id: string) {
    const e = await this.find(member, id);
    const money = hasPermission(member, 'finance', 'view');
    const inScope = { project: { ...projectAccessWhere(member), id: { notIn: excludedProjects(member, 'equipment') } } };
    const [readings, run, moves, services, fuel, spent] = await Promise.all([
      this.prisma.equipmentReading.findMany({ where: { equipmentId: id, ...inScope }, include: { project: { select: { id: true, name: true } } }, orderBy: [{ date: 'desc' }, { createdAt: 'desc' }], take: 200 }),
      this.prisma.equipmentReading.aggregate({ where: { equipmentId: id }, _sum: { quantity: true } }),
      this.prisma.equipmentMove.findMany({ where: { equipmentId: id }, orderBy: [{ date: 'desc' }, { createdAt: 'desc' }], take: 100 }),
      this.prisma.equipmentService.findMany({ where: { equipmentId: id }, orderBy: [{ date: 'desc' }, { createdAt: 'desc' }] }),
      e.fuelMaterialId ? this.prisma.materialEntryLine.aggregate({ where: { materialId: e.fuelMaterialId, entry: { equipmentId: id, type: 'used', deletedAt: null } }, _sum: { quantity: true } }) : null,
      money
        ? this.prisma.transaction.findMany({
            where: { equipmentId: id, deletedAt: null, approvalStatus: 'approved', ...(member.isAdmin ? {} : inScope) },
            select: { id: true, date: true, type: true, reference: true, notes: true, subtotal: true, party: { select: { name: true } } },
            orderBy: { date: 'desc' },
          })
        : null,
    ]);
    const [names, tasks, projects, files] = await Promise.all([
      userNames(this.prisma, [...readings.map((r) => r.createdById), ...services.map((s) => s.createdById)]),
      this.prisma.task.findMany({ where: { id: { in: readings.map((r) => r.taskId).filter((x): x is string => !!x) } }, select: { id: true, name: true } }),
      this.prisma.project.findMany({ where: { id: { in: moves.map((m) => m.projectId).filter((x): x is string => !!x) } }, select: { id: true, name: true } }),
      this.attachments.listFor('equipment_document', e.documents.map((d) => d.id)),
    ]);
    const task = new Map(tasks.map((t) => [t.id, t]));
    const projectName = new Map(projects.map((p) => [p.id, p.name]));
    const ran = Number(run._sum.quantity ?? 0);
    const burnt = Number(fuel?._sum.quantity ?? 0);
    const by = (userId: string | null) => (userId ? names.get(userId) ?? null : null);
    const detail: EquipmentDetail = {
      ...this.row(e),
      fuel: e.fuel,
      expectedMileage: num(e.expectedMileage),
      purchaseDate: isoDate(e.purchaseDate),
      purchaseAmount: money ? num(e.purchaseAmount) : null,
      rentRate: money ? num(e.rentRate) : null,
      rentPer: e.rentPer as RentPeriod,
      serviceReading: num(e.serviceReading),
      serviceDate: isoDate(e.serviceDate),
      notes: e.notes,
      readings: readings.map((r) => ({
        id: r.id,
        date: isoDate(r.date)!,
        project: r.project,
        shift: r.shift as 'day' | 'night' | null,
        opening: num(r.opening),
        closing: num(r.closing),
        quantity: Number(r.quantity),
        idleHours: num(r.idleHours),
        task: r.taskId ? task.get(r.taskId) ?? null : null,
        operator: r.operator,
        note: r.note,
        by: by(r.createdById),
      })),
      moves: moves.map((m) => ({ id: m.id, date: isoDate(m.date)!, project: m.projectId ? projectName.get(m.projectId) ?? 'Removed project' : null, note: m.note })),
      documents: e.documents.map((d) => ({ id: d.id, name: d.name, number: d.number, expiresOn: isoDate(d.expiresOn), attachments: files.get(d.id) ?? [] })),
      services: services.map((s) => ({ id: s.id, date: isoDate(s.date)!, reading: num(s.reading), details: s.details, by: by(s.createdById) })),
      usage: { run: round2(ran), fuel: round2(burnt), mileage: mileage(ran, burnt) },
      cost: spent && round2(spent.reduce((s, t) => s + Number(t.subtotal), 0)),
      expenses: (spent ?? []).slice(0, 100).map((t) => ({ id: t.id, date: isoDate(t.date)!, label: [t.party?.name, t.notes ?? t.reference].filter(Boolean).join(' · ') || transactionLabel({ type: t.type as TransactionKind, equipment: id }), amount: Number(t.subtotal) })),
    };
    return detail;
  }

  async find(member: MemberContext, id: string) {
    const e = await this.prisma.equipment.findFirst({ where: { AND: [this.scope(member), { id }] }, include: INCLUDE });
    if (!e) throw new NotFoundException('Equipment not found');
    return e;
  }

  private async locked(member: MemberContext, id: string) {
    await lockKey(this.prisma, `equipment:${id}`);
    return this.find(member, id);
  }

  // ---------- The register ----------

  async create(member: MemberContext, body: EquipmentBody) {
    await this.assertRefs(member, body);
    const { id } = await this.prisma.equipment.create({ data: { ...body, companyId: member.companyId } });
    await this.log(member, id, 'create', body);
    return id;
  }

  async update(member: MemberContext, id: string, body: EquipmentBody) {
    const e = await this.locked(member, id);
    await this.assertRefs(member, body, id);
    if (body.measure !== e.measure && e.readings.length) throw fieldError('measure', 'Readings are recorded in the present way, so this can’t change');
    await claimVersion(this.prisma, 'equipment', id);
    // Someone who can't see money doesn't wipe what they weren't shown.
    const hidden = hasPermission(member, 'finance', 'view') ? {} : { purchaseAmount: e.purchaseAmount, rentRate: e.rentRate };
    await this.prisma.equipment.update({ where: { id }, data: { ...body, ...hidden } });
    await this.log(member, id, 'update', body);
  }

  async setActive(member: MemberContext, id: string, active: boolean) {
    await this.locked(member, id);
    await this.prisma.equipment.update({ where: { id }, data: { active, version: { increment: 1 } } });
    await this.log(member, id, active ? 'activate' : 'deactivate');
  }

  /** Only for one added by mistake: anything recorded on it keeps it in the register. */
  async remove(member: MemberContext, id: string) {
    const e = await this.locked(member, id);
    const [entries, spent] = await Promise.all([this.prisma.materialEntry.count({ where: { equipmentId: id } }), this.prisma.transaction.count({ where: { equipmentId: id } })]);
    if (e.readings.length || entries || spent) throw new BadRequestException('Readings, fuel or expenses are recorded on this equipment. Mark it inactive instead');
    await this.attachments.removeFor('equipment_document', e.documents.map((d) => d.id));
    await this.prisma.equipment.delete({ where: { id } });
    await this.log(member, id, 'delete', { name: e.name, number: e.code });
  }

  async move(member: MemberContext, id: string, body: z.output<typeof equipmentMoveSchema>) {
    const e = await this.locked(member, id);
    if (!e.active) throw new BadRequestException('This equipment is inactive');
    if (body.projectId === e.projectId) throw fieldError('projectId', body.projectId ? 'It is already on this project' : 'It is not on a project now');
    if (body.projectId) {
      sectionMember(member, body.projectId, 'equipment');
      await getAccessibleProject(this.prisma, member, body.projectId).catch(() => {
        throw fieldError('projectId', 'Pick a project you can open');
      });
    }
    if (body.date > todayDate()) throw fieldError('date', 'Pick today or an earlier date');
    await this.workflow.assertDate(member, body.date);
    await this.prisma.equipmentMove.create({ data: { ...body, equipmentId: id, createdById: member.userId } });
    await this.prisma.equipment.update({ where: { id }, data: { projectId: body.projectId, version: { increment: 1 } } });
    await this.log(member, id, 'move', body);
  }

  // ---------- Readings ----------

  /**
   * One shift's work. A meter carries on from the last reading and never runs backwards, unless it was replaced; the
   * readings before and after a late entry are checked too.
   */
  async addReading(member: MemberContext, id: string, body: EquipmentReadingBody) {
    const e = await this.locked(member, id);
    if (!e.active) throw new BadRequestException('This equipment is inactive');
    if (!e.projectId) throw new BadRequestException('Move it to a project before recording work');
    if (body.date > todayDate()) throw fieldError('date', 'Readings can’t be recorded for a future date');
    await this.workflow.assertDate(member, body.date);
    if (body.taskId && !(await this.prisma.task.count({ where: { id: body.taskId, projectId: e.projectId, deletedAt: null } }))) throw fieldError('taskId', 'Pick a task of this project');

    let { opening, closing, quantity } = body;
    if (e.measure === 'output') {
      if (quantity === null || quantity <= 0) throw fieldError('quantity', 'Enter how much was produced');
      opening = closing = null;
    } else {
      const [before, after] = await Promise.all([
        this.prisma.equipmentReading.findFirst({ where: { equipmentId: id, date: { lte: body.date }, closing: { not: null } }, orderBy: [{ date: 'desc' }, { createdAt: 'desc' }] }),
        this.prisma.equipmentReading.findFirst({ where: { equipmentId: id, date: { gt: body.date }, opening: { not: null } }, orderBy: [{ date: 'asc' }, { createdAt: 'asc' }] }),
      ]);
      const last = num(before?.closing ?? null);
      opening ??= last;
      if (opening === null) throw fieldError('opening', 'Enter the opening reading');
      if (closing === null) throw fieldError('closing', 'Enter the closing reading');
      if (closing < opening) throw fieldError('closing', `Closing can’t be below the opening reading of ${fmtQty(opening)}`);
      if (!body.meterReset && last !== null && opening < last) throw fieldError('opening', `The last reading was ${fmtQty(last)} ${e.unit}. If the meter was replaced, tick “Meter was reset”`);
      const next = num(after?.opening ?? null);
      // After a replacement the next reading starts low, which says nothing about this one.
      if (next !== null && last !== null && next >= last && closing > next) throw fieldError('closing', `A later reading starts at ${fmtQty(next)} ${e.unit}`);
      quantity = round2(closing - opening);
    }
    const { meterReset: _reset, attachmentIds, ...data } = body;
    const r = await this.prisma.equipmentReading.create({ data: { ...data, opening, closing, quantity: quantity!, equipmentId: id, projectId: e.projectId, createdById: member.userId } });
    await this.attachments.claim(attachmentIds, { companyId: member.companyId, projectId: e.projectId, userId: member.userId }, { type: 'equipment_reading', id: r.id });
    await this.log(member, id, 'reading', { ...data, opening, closing, quantity });
  }

  async removeReading(member: MemberContext, id: string, readingId: string) {
    await this.locked(member, id);
    const r = await this.prisma.equipmentReading.findFirst({ where: { id: readingId, equipmentId: id, project: projectAccessWhere(member) } });
    if (!r) throw new NotFoundException('Reading not found');
    if (r.createdById !== member.userId && !hasPermission(member, 'equipment', 'delete')) throw new BadRequestException('Only the person who recorded this can remove it');
    await this.workflow.assertDate(member, r.date);
    await this.prisma.equipmentReading.delete({ where: { id: readingId } });
    await this.attachments.removeFor('equipment_reading', [readingId]);
    await this.log(member, id, 'reading_delete', { date: r.date, quantity: Number(r.quantity) });
  }

  // ---------- Papers and service ----------

  async addDocument(member: MemberContext, id: string, body: z.output<typeof equipmentDocumentSchema>) {
    await this.find(member, id);
    const { attachmentIds, ...data } = body;
    const d = await this.prisma.equipmentDocument.create({ data: { ...data, equipmentId: id } });
    await this.attachments.claim(attachmentIds, { companyId: member.companyId, projectId: null, userId: member.userId }, { type: 'equipment_document', id: d.id });
    await this.log(member, id, 'document_add', data);
  }

  async removeDocument(member: MemberContext, id: string, documentId: string) {
    const e = await this.find(member, id);
    const d = e.documents.find((x) => x.id === documentId);
    if (!d) throw new NotFoundException('Document not found');
    await this.prisma.equipmentDocument.delete({ where: { id: documentId } });
    await this.attachments.removeFor('equipment_document', [documentId]);
    await this.log(member, id, 'document_delete', { name: d.name });
  }

  /** Records a service done; when the next one is due replaces the old due date and reading. */
  async addService(member: MemberContext, id: string, body: z.output<typeof equipmentServiceSchema>) {
    const e = await this.locked(member, id);
    if (body.date > todayDate()) throw fieldError('date', 'Pick today or an earlier date');
    if (body.nextDate && body.nextDate <= body.date) throw fieldError('nextDate', 'The next service comes after this one');
    if (body.nextReading !== null && body.reading !== null && body.nextReading <= body.reading) throw fieldError('nextReading', 'The next service comes after this one');
    const { nextDate, nextReading, ...data } = body;
    await this.prisma.equipmentService.create({ data: { ...data, equipmentId: id, createdById: member.userId } });
    await this.prisma.equipment.update({ where: { id: e.id }, data: { serviceDate: nextDate, serviceReading: nextReading, version: { increment: 1 } } });
    await this.log(member, id, 'service', body);
  }

  // ---------- Checks ----------

  private async assertRefs(member: MemberContext, body: EquipmentBody, id?: string) {
    // Two saved at once with one number: the database's own rule catches the second.
    const twin = await this.prisma.equipment.findFirst({ where: { companyId: member.companyId, code: { equals: body.code, mode: 'insensitive' }, ...(id ? { id: { not: id } } : {}) }, select: { name: true } });
    if (twin) throw fieldError('code', `${body.code} is already used by ${twin.name}`);
    if (body.vendorId && !(await this.prisma.party.count({ where: { id: body.vendorId, companyId: member.companyId, deletedAt: null } }))) throw fieldError('vendorId', 'Pick a valid party');
    if (body.fuelMaterialId && !(await this.prisma.material.count({ where: { id: body.fuelMaterialId, companyId: member.companyId, deletedAt: null } }))) throw fieldError('fuelMaterialId', 'Pick a material from the library');
  }

  private log(member: MemberContext, id: string, action: string, changes?: object) {
    return this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'equipment', entityId: id, action, changes });
  }
}
