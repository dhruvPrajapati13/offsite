import { BadRequestException, Body, Controller, Delete, ForbiddenException, Get, HttpCode, Param, Patch, Post, Put, Res, StreamableFile, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { z } from 'zod';
import {
  boqAgreeSchema,
  boqImportSchema,
  boqInvoiceSchema,
  boqItemSchema,
  boqLinksSchema,
  boqMeasurementSchema,
  boqMilestoneSchema,
  boqSchema,
  boqSectionSchema,
  projectBudgetSchema,
  requiredDate,
  type ActionKey,
} from '@offsite/shared';
import { PrismaService } from '../prisma/prisma.service.js';
import { AuditService } from '../common/audit.service.js';
import { getAccessibleProject } from '../common/project-access.js';
import { CurrentMember, hasPermission, RequirePermission, type MemberContext } from '../common/request-context.js';
import { OwnTransactions } from '../common/unit-of-work.interceptor.js';
import { BillingService } from './billing.service.js';
import { boqTemplate, boqWorkbook, readBoqSheet } from './boq-excel.js';
import { BoqService } from './boq.service.js';
import { CommercialService } from './commercial.service.js';
import { ProformasService } from './proformas.service.js';

const uuid = { schema: z.uuid() };
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const dateBody = z.object({ date: requiredDate });
type Out<T extends z.ZodType> = z.output<T>;

/** Bills change the books, so raising one also needs project finance rights. */
function needsFinance(member: MemberContext, action: ActionKey) {
  if (!hasPermission(member, 'finance', action)) throw new ForbiddenException("Your role doesn't allow this action");
}

/** BOQs of a project, their items, work done, milestones and the bills raised from them. */
@Controller('companies/:companyId/projects/:projectId/boqs')
export class BoqController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly boqs: BoqService,
    private readonly billing: BillingService,
    private readonly proformas: ProformasService,
  ) {}

  private open(member: MemberContext, projectId: string) {
    return getAccessibleProject(this.prisma, member, projectId);
  }

  private async codes(member: MemberContext) {
    return this.prisma.costCode.findMany({ where: { companyId: member.companyId, deletedAt: null }, select: { id: true, code: true, name: true }, orderBy: { code: 'asc' } });
  }

  private file(res: Response, bytes: Buffer, name: string) {
    res.setHeader('Cache-Control', 'no-store');
    return new StreamableFile(bytes, { type: XLSX, disposition: `attachment; filename="${name.replace(/[^\w.-]+/g, '-')}"` });
  }

  @Get()
  @RequirePermission('boq', 'view')
  async list(@CurrentMember() m: MemberContext, @Param('projectId', uuid) projectId: string) {
    await this.open(m, projectId);
    return (await this.boqs.load({ companyId: m.companyId, projectId })).map((b) => this.boqs.listRow(b));
  }

  @Get('import-template')
  @RequirePermission('boq', 'view')
  async template(@CurrentMember() m: MemberContext, @Res({ passthrough: true }) res: Response) {
    return this.file(res, await boqTemplate(await this.codes(m)), 'BOQ-template.xlsx');
  }

  @Post()
  @RequirePermission('boq', 'create')
  async create(@CurrentMember() m: MemberContext, @Param('projectId', uuid) projectId: string, @Body({ schema: boqSchema }) body: Out<typeof boqSchema>) {
    await this.open(m, projectId);
    return this.boqs.detail(m, projectId, await this.boqs.create(m, projectId, body));
  }

  @Get(':boqId')
  @RequirePermission('boq', 'view')
  async detail(@CurrentMember() m: MemberContext, @Param('projectId', uuid) projectId: string, @Param('boqId', uuid) boqId: string) {
    await this.open(m, projectId);
    return this.boqs.detail(m, projectId, boqId);
  }

  @Patch(':boqId')
  @RequirePermission('boq', 'edit')
  async update(@CurrentMember() m: MemberContext, @Param('projectId', uuid) projectId: string, @Param('boqId', uuid) boqId: string, @Body({ schema: boqSchema }) body: Out<typeof boqSchema>) {
    await this.open(m, projectId);
    await this.boqs.update(m, projectId, boqId, body);
    return { ok: true };
  }

  @Delete(':boqId')
  @RequirePermission('boq', 'delete')
  @HttpCode(204)
  async remove(@CurrentMember() m: MemberContext, @Param('projectId', uuid) projectId: string, @Param('boqId', uuid) boqId: string) {
    await this.open(m, projectId);
    await this.boqs.remove(m, projectId, boqId);
  }

  @Post(':boqId/agree')
  @RequirePermission('boq', 'approve')
  @HttpCode(200)
  async agree(@CurrentMember() m: MemberContext, @Param('projectId', uuid) projectId: string, @Param('boqId', uuid) boqId: string, @Body({ schema: boqAgreeSchema }) body: Out<typeof boqAgreeSchema>) {
    await this.open(m, projectId);
    await this.boqs.agree(m, projectId, boqId, body.note);
    return { ok: true };
  }

  @Post(':boqId/revise')
  @RequirePermission('boq', 'edit')
  @HttpCode(200)
  async revise(@CurrentMember() m: MemberContext, @Param('projectId', uuid) projectId: string, @Param('boqId', uuid) boqId: string) {
    await this.open(m, projectId);
    await this.boqs.revise(m, projectId, boqId);
    return { ok: true };
  }

  @Get(':boqId/revisions/:revision')
  @RequirePermission('boq', 'view')
  async revision(@CurrentMember() m: MemberContext, @Param('projectId', uuid) projectId: string, @Param('boqId', uuid) boqId: string, @Param('revision', { schema: z.coerce.number().int().positive() }) revision: number) {
    await this.open(m, projectId);
    await this.boqs.one(m, projectId, boqId);
    const r = await this.prisma.boqRevision.findUnique({ where: { boqId_revision: { boqId, revision } } });
    if (!r) throw new BadRequestException('There is no such revision');
    return { revision: r.revision, value: Number(r.value), note: r.note, snapshot: r.snapshot };
  }

  @Get(':boqId/export')
  @RequirePermission('boq', 'view')
  async export(@CurrentMember() m: MemberContext, @Param('projectId', uuid) projectId: string, @Param('boqId', uuid) boqId: string, @Res({ passthrough: true }) res: Response) {
    await this.open(m, projectId);
    const [boq, codes] = await Promise.all([this.boqs.one(m, projectId, boqId), this.codes(m)]);
    return this.file(res, await boqWorkbook(boq, new Map(codes.map((c) => [c.id, c.code]))), `${boq.row.number}.xlsx`);
  }

  /** Reads an Excel file and shows what it holds. Saves nothing. */
  @Post(':boqId/import/preview')
  @RequirePermission('boq', 'edit')
  @OwnTransactions()
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 5 * 1024 * 1024, files: 1 } }))
  @HttpCode(200)
  async preview(@CurrentMember() m: MemberContext, @Param('projectId', uuid) projectId: string, @Param('boqId', uuid) boqId: string, @UploadedFile() file?: { buffer: Buffer }) {
    await this.open(m, projectId);
    await this.boqs.one(m, projectId, boqId);
    if (!file) throw new BadRequestException('Pick an Excel file');
    return readBoqSheet(file.buffer, new Map((await this.codes(m)).map((c) => [c.code.toLowerCase(), c.id])));
  }

  @Post(':boqId/import')
  @RequirePermission('boq', 'edit')
  async import(@CurrentMember() m: MemberContext, @Param('projectId', uuid) projectId: string, @Param('boqId', uuid) boqId: string, @Body({ schema: boqImportSchema }) body: Out<typeof boqImportSchema>) {
    await this.open(m, projectId);
    return this.boqs.importItems(m, projectId, boqId, body.rows);
  }

  // ---------- Sections and items ----------

  @Post(':boqId/sections')
  @RequirePermission('boq', 'edit')
  async addSection(@CurrentMember() m: MemberContext, @Param('projectId', uuid) projectId: string, @Param('boqId', uuid) boqId: string, @Body({ schema: boqSectionSchema }) body: { name: string }) {
    await this.open(m, projectId);
    return this.boqs.addSection(m, projectId, boqId, body.name);
  }

  @Patch(':boqId/sections/:id')
  @RequirePermission('boq', 'edit')
  async renameSection(@CurrentMember() m: MemberContext, @Param('projectId', uuid) projectId: string, @Param('boqId', uuid) boqId: string, @Param('id', uuid) id: string, @Body({ schema: boqSectionSchema }) body: { name: string }) {
    await this.open(m, projectId);
    await this.boqs.renameSection(m, projectId, boqId, id, body.name);
    return { ok: true };
  }

  @Delete(':boqId/sections/:id')
  @RequirePermission('boq', 'edit')
  @HttpCode(204)
  async removeSection(@CurrentMember() m: MemberContext, @Param('projectId', uuid) projectId: string, @Param('boqId', uuid) boqId: string, @Param('id', uuid) id: string) {
    await this.open(m, projectId);
    await this.boqs.removeSection(m, projectId, boqId, id);
  }

  @Post(':boqId/items')
  @RequirePermission('boq', 'edit')
  async addItem(@CurrentMember() m: MemberContext, @Param('projectId', uuid) projectId: string, @Param('boqId', uuid) boqId: string, @Body({ schema: boqItemSchema }) body: Out<typeof boqItemSchema>) {
    await this.open(m, projectId);
    return this.boqs.addItem(m, projectId, boqId, body);
  }

  @Patch(':boqId/items/:id')
  @RequirePermission('boq', 'edit')
  async updateItem(@CurrentMember() m: MemberContext, @Param('projectId', uuid) projectId: string, @Param('boqId', uuid) boqId: string, @Param('id', uuid) id: string, @Body({ schema: boqItemSchema }) body: Out<typeof boqItemSchema>) {
    await this.open(m, projectId);
    await this.boqs.updateItem(m, projectId, boqId, id, body);
    return { ok: true };
  }

  @Delete(':boqId/items/:id')
  @RequirePermission('boq', 'edit')
  @HttpCode(204)
  async removeItem(@CurrentMember() m: MemberContext, @Param('projectId', uuid) projectId: string, @Param('boqId', uuid) boqId: string, @Param('id', uuid) id: string) {
    await this.open(m, projectId);
    await this.boqs.removeItem(m, projectId, boqId, id);
  }

  @Put(':boqId/items/:id/tasks')
  @RequirePermission('boq', 'edit')
  async setLinks(@CurrentMember() m: MemberContext, @Param('projectId', uuid) projectId: string, @Param('boqId', uuid) boqId: string, @Param('id', uuid) id: string, @Body({ schema: boqLinksSchema }) body: Out<typeof boqLinksSchema>) {
    await this.open(m, projectId);
    await this.boqs.setLinks(m, projectId, boqId, id, body);
    return { ok: true };
  }

  @Get(':boqId/items/:id/measurements')
  @RequirePermission('boq', 'view')
  async measurements(@CurrentMember() m: MemberContext, @Param('projectId', uuid) projectId: string, @Param('boqId', uuid) boqId: string, @Param('id', uuid) id: string) {
    await this.open(m, projectId);
    return this.boqs.measurements(m, projectId, boqId, id);
  }

  @Post(':boqId/items/:id/measurements')
  @RequirePermission('boq', 'edit')
  async measure(@CurrentMember() m: MemberContext, @Param('projectId', uuid) projectId: string, @Param('boqId', uuid) boqId: string, @Param('id', uuid) id: string, @Body({ schema: boqMeasurementSchema }) body: Out<typeof boqMeasurementSchema>) {
    await this.open(m, projectId);
    await this.boqs.measure(m, projectId, boqId, id, body);
    return { ok: true };
  }

  @Delete(':boqId/items/:id/measurements/:measurementId')
  @RequirePermission('boq', 'edit')
  @HttpCode(204)
  async removeMeasurement(@CurrentMember() m: MemberContext, @Param('projectId', uuid) projectId: string, @Param('boqId', uuid) boqId: string, @Param('id', uuid) id: string, @Param('measurementId', uuid) measurementId: string) {
    await this.open(m, projectId);
    await this.boqs.removeMeasurement(m, projectId, boqId, id, measurementId);
  }

  // ---------- Milestones ----------

  @Post(':boqId/milestones')
  @RequirePermission('boq', 'edit')
  async addMilestone(@CurrentMember() m: MemberContext, @Param('projectId', uuid) projectId: string, @Param('boqId', uuid) boqId: string, @Body({ schema: boqMilestoneSchema }) body: Out<typeof boqMilestoneSchema>) {
    await this.open(m, projectId);
    await this.boqs.saveMilestone(m, projectId, boqId, null, body);
    return { ok: true };
  }

  @Patch(':boqId/milestones/:id')
  @RequirePermission('boq', 'edit')
  async updateMilestone(@CurrentMember() m: MemberContext, @Param('projectId', uuid) projectId: string, @Param('boqId', uuid) boqId: string, @Param('id', uuid) id: string, @Body({ schema: boqMilestoneSchema }) body: Out<typeof boqMilestoneSchema>) {
    await this.open(m, projectId);
    await this.boqs.saveMilestone(m, projectId, boqId, id, body);
    return { ok: true };
  }

  @Delete(':boqId/milestones/:id')
  @RequirePermission('boq', 'edit')
  @HttpCode(204)
  async removeMilestone(@CurrentMember() m: MemberContext, @Param('projectId', uuid) projectId: string, @Param('boqId', uuid) boqId: string, @Param('id', uuid) id: string) {
    await this.open(m, projectId);
    await this.boqs.removeMilestone(m, projectId, boqId, id);
  }

  // ---------- Invoices ----------

  @Get(':boqId/invoices')
  @RequirePermission('boq', 'view')
  async invoices(@CurrentMember() m: MemberContext, @Param('projectId', uuid) projectId: string, @Param('boqId', uuid) boqId: string) {
    await this.open(m, projectId);
    const [invoices, proformas] = await Promise.all([this.billing.list(m, projectId, boqId), this.proformas.rows({ companyId: m.companyId, projectId, boqId, deletedAt: null })]);
    return { invoices, proformas };
  }

  @Get(':boqId/invoices/:id')
  @RequirePermission('boq', 'view')
  async invoice(@CurrentMember() m: MemberContext, @Param('projectId', uuid) projectId: string, @Param('boqId', uuid) boqId: string, @Param('id', uuid) id: string) {
    await this.open(m, projectId);
    return this.billing.detail(m, projectId, boqId, id);
  }

  @Post(':boqId/invoices')
  @RequirePermission('boq', 'view')
  async createInvoice(@CurrentMember() m: MemberContext, @Param('projectId', uuid) projectId: string, @Param('boqId', uuid) boqId: string, @Body({ schema: boqInvoiceSchema }) body: Out<typeof boqInvoiceSchema>) {
    needsFinance(m, 'create');
    await this.open(m, projectId);
    return this.billing.detail(m, projectId, boqId, await this.billing.save(m, projectId, boqId, body));
  }

  @Patch(':boqId/invoices/:id')
  @RequirePermission('boq', 'view')
  async updateInvoice(@CurrentMember() m: MemberContext, @Param('projectId', uuid) projectId: string, @Param('boqId', uuid) boqId: string, @Param('id', uuid) id: string, @Body({ schema: boqInvoiceSchema }) body: Out<typeof boqInvoiceSchema>) {
    needsFinance(m, 'edit');
    await this.open(m, projectId);
    return this.billing.detail(m, projectId, boqId, await this.billing.save(m, projectId, boqId, body, id));
  }

  @Delete(':boqId/invoices/:id')
  @RequirePermission('boq', 'view')
  @HttpCode(204)
  async removeInvoice(@CurrentMember() m: MemberContext, @Param('projectId', uuid) projectId: string, @Param('boqId', uuid) boqId: string, @Param('id', uuid) id: string) {
    needsFinance(m, 'delete');
    await this.open(m, projectId);
    await this.billing.remove(m, projectId, boqId, id);
  }

  @Post(':boqId/invoices/:id/retention')
  @RequirePermission('boq', 'view')
  @HttpCode(200)
  async releaseRetention(@CurrentMember() m: MemberContext, @Param('projectId', uuid) projectId: string, @Param('boqId', uuid) boqId: string, @Param('id', uuid) id: string, @Body({ schema: dateBody }) body: Out<typeof dateBody>) {
    needsFinance(m, 'edit');
    await this.open(m, projectId);
    await this.billing.setRetentionReleased(m, projectId, boqId, id, body.date);
    return { ok: true };
  }

  @Delete(':boqId/invoices/:id/retention')
  @RequirePermission('boq', 'view')
  @HttpCode(204)
  async holdRetention(@CurrentMember() m: MemberContext, @Param('projectId', uuid) projectId: string, @Param('boqId', uuid) boqId: string, @Param('id', uuid) id: string) {
    needsFinance(m, 'edit');
    await this.open(m, projectId);
    await this.billing.setRetentionReleased(m, projectId, boqId, id, null);
  }

  // ---------- Proforma invoices ----------

  @Get(':boqId/proformas/:id')
  @RequirePermission('boq', 'view')
  async proforma(@CurrentMember() m: MemberContext, @Param('projectId', uuid) projectId: string, @Param('boqId', uuid) boqId: string, @Param('id', uuid) id: string) {
    await this.open(m, projectId);
    const p = await this.billing.proforma(m, projectId, boqId, id);
    return { id: p.id, version: p.version, status: p.status, invoiceId: p.invoiceId, ...(p.detail as object) };
  }

  @Post(':boqId/proformas')
  @RequirePermission('boq', 'view')
  async createProforma(@CurrentMember() m: MemberContext, @Param('projectId', uuid) projectId: string, @Param('boqId', uuid) boqId: string, @Body({ schema: boqInvoiceSchema }) body: Out<typeof boqInvoiceSchema>) {
    needsFinance(m, 'create');
    await this.open(m, projectId);
    return { id: await this.billing.saveProforma(m, projectId, boqId, body) };
  }

  @Patch(':boqId/proformas/:id')
  @RequirePermission('boq', 'view')
  async updateProforma(@CurrentMember() m: MemberContext, @Param('projectId', uuid) projectId: string, @Param('boqId', uuid) boqId: string, @Param('id', uuid) id: string, @Body({ schema: boqInvoiceSchema }) body: Out<typeof boqInvoiceSchema>) {
    needsFinance(m, 'create');
    await this.open(m, projectId);
    return { id: await this.billing.saveProforma(m, projectId, boqId, body, id) };
  }

  @Post(':boqId/proformas/:id/convert')
  @RequirePermission('boq', 'view')
  async convertProforma(@CurrentMember() m: MemberContext, @Param('projectId', uuid) projectId: string, @Param('boqId', uuid) boqId: string, @Param('id', uuid) id: string, @Body({ schema: dateBody }) body: Out<typeof dateBody>) {
    needsFinance(m, 'create');
    await this.open(m, projectId);
    return { invoiceId: await this.billing.convert(m, projectId, boqId, id, body.date) };
  }

  @Post(':boqId/proformas/:id/cancel')
  @RequirePermission('boq', 'view')
  @HttpCode(200)
  async cancelProforma(@CurrentMember() m: MemberContext, @Param('projectId', uuid) projectId: string, @Param('boqId', uuid) boqId: string, @Param('id', uuid) id: string) {
    needsFinance(m, 'create');
    await this.open(m, projectId);
    await this.billing.cancelProforma(m, projectId, boqId, id);
    return { ok: true };
  }
}

/** A project's budget per cost code. */
@Controller('companies/:companyId/projects/:projectId/budget')
export class BudgetController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly commercial: CommercialService,
    private readonly audit: AuditService,
  ) {}

  @Get()
  @RequirePermission('boq', 'view')
  async get(@CurrentMember() m: MemberContext, @Param('projectId', uuid) projectId: string) {
    await getAccessibleProject(this.prisma, m, projectId);
    return this.commercial.budget(m, projectId);
  }

  @Put()
  @RequirePermission('boq', 'edit')
  async set(@CurrentMember() m: MemberContext, @Param('projectId', uuid) projectId: string, @Body({ schema: projectBudgetSchema }) body: Out<typeof projectBudgetSchema>) {
    await getAccessibleProject(this.prisma, m, projectId);
    const total = await this.commercial.setBudget(m, projectId, body.lines);
    await this.audit.log({ companyId: m.companyId, userId: m.userId, entity: 'project_budget', entityId: projectId, action: 'update', changes: { total } });
    return this.commercial.budget(m, projectId);
  }
}
