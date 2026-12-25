import { Body, Controller, Delete, ForbiddenException, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { ORDER_STATUSES, orderStatusSchema, purchaseOrderSchema, requiredDate, workBillSchema, workMeasurementSchema, workOrderSchema, type ActionKey } from '@offsite/shared';
import { getAccessibleProject } from '../common/project-access.js';
import { CurrentMember, hasPermission, RequirePermission, type MemberContext } from '../common/request-context.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { PurchaseOrdersService } from './purchase-orders.service.js';
import { WorkOrdersService } from './work-orders.service.js';

const uuid = { schema: z.uuid() };
const listQuery = z.object({ status: z.enum(ORDER_STATUSES).optional() });
const dateBody = z.object({ date: requiredDate });
type Out<T extends z.ZodType> = z.output<T>;

/** Bills change the books, so raising one also needs project finance rights. */
function needsFinance(member: MemberContext, action: ActionKey) {
  if (!hasPermission(member, 'finance', action)) throw new ForbiddenException("Your role doesn't allow this action");
}

@Controller('companies/:companyId/projects/:projectId/purchase-orders')
export class PurchaseOrdersController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly orders: PurchaseOrdersService,
  ) {}

  @Get()
  @RequirePermission('purchasing', 'view')
  async list(@CurrentMember() m: MemberContext, @Param('projectId', uuid) projectId: string, @Query({ schema: listQuery }) q: Out<typeof listQuery>) {
    await getAccessibleProject(this.prisma, m, projectId);
    return this.orders.list(m, projectId, q);
  }

  @Post()
  @RequirePermission('purchasing', 'create')
  async create(@CurrentMember() m: MemberContext, @Param('projectId', uuid) projectId: string, @Body({ schema: purchaseOrderSchema }) body: Out<typeof purchaseOrderSchema>) {
    await getAccessibleProject(this.prisma, m, projectId);
    return this.orders.detail(m, projectId, await this.orders.save(m, projectId, body));
  }

  @Get(':orderId')
  @RequirePermission('purchasing', 'view')
  async detail(@CurrentMember() m: MemberContext, @Param('projectId', uuid) projectId: string, @Param('orderId', uuid) id: string) {
    await getAccessibleProject(this.prisma, m, projectId);
    return this.orders.detail(m, projectId, id);
  }

  @Patch(':orderId')
  @RequirePermission('purchasing', 'edit')
  async update(@CurrentMember() m: MemberContext, @Param('projectId', uuid) projectId: string, @Param('orderId', uuid) id: string, @Body({ schema: purchaseOrderSchema }) body: Out<typeof purchaseOrderSchema>) {
    await getAccessibleProject(this.prisma, m, projectId);
    return this.orders.detail(m, projectId, await this.orders.save(m, projectId, body, id));
  }

  @Post(':orderId/status')
  @RequirePermission('purchasing', 'edit')
  @HttpCode(200)
  async status(@CurrentMember() m: MemberContext, @Param('projectId', uuid) projectId: string, @Param('orderId', uuid) id: string, @Body({ schema: orderStatusSchema }) body: Out<typeof orderStatusSchema>) {
    await getAccessibleProject(this.prisma, m, projectId);
    await this.orders.setStatus(m, projectId, id, body.status);
    return this.orders.detail(m, projectId, id);
  }
}

@Controller('companies/:companyId/projects/:projectId/work-orders')
export class WorkOrdersController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly orders: WorkOrdersService,
  ) {}

  @Get()
  @RequirePermission('subcontracts', 'view')
  async list(@CurrentMember() m: MemberContext, @Param('projectId', uuid) projectId: string, @Query({ schema: listQuery }) q: Out<typeof listQuery>) {
    await getAccessibleProject(this.prisma, m, projectId);
    return this.orders.list(m, projectId, q);
  }

  @Post()
  @RequirePermission('subcontracts', 'create')
  async create(@CurrentMember() m: MemberContext, @Param('projectId', uuid) projectId: string, @Body({ schema: workOrderSchema }) body: Out<typeof workOrderSchema>) {
    await getAccessibleProject(this.prisma, m, projectId);
    return this.orders.detail(m, projectId, await this.orders.save(m, projectId, body));
  }

  @Get(':orderId')
  @RequirePermission('subcontracts', 'view')
  async detail(@CurrentMember() m: MemberContext, @Param('projectId', uuid) projectId: string, @Param('orderId', uuid) id: string) {
    await getAccessibleProject(this.prisma, m, projectId);
    return this.orders.detail(m, projectId, id);
  }

  @Patch(':orderId')
  @RequirePermission('subcontracts', 'edit')
  async update(@CurrentMember() m: MemberContext, @Param('projectId', uuid) projectId: string, @Param('orderId', uuid) id: string, @Body({ schema: workOrderSchema }) body: Out<typeof workOrderSchema>) {
    await getAccessibleProject(this.prisma, m, projectId);
    return this.orders.detail(m, projectId, await this.orders.save(m, projectId, body, id));
  }

  @Post(':orderId/status')
  @RequirePermission('subcontracts', 'edit')
  @HttpCode(200)
  async status(@CurrentMember() m: MemberContext, @Param('projectId', uuid) projectId: string, @Param('orderId', uuid) id: string, @Body({ schema: orderStatusSchema }) body: Out<typeof orderStatusSchema>) {
    await getAccessibleProject(this.prisma, m, projectId);
    await this.orders.setStatus(m, projectId, id, body.status);
    return this.orders.detail(m, projectId, id);
  }

  @Post(':orderId/measurements')
  @RequirePermission('subcontracts', 'view')
  async measure(@CurrentMember() m: MemberContext, @Param('projectId', uuid) projectId: string, @Param('orderId', uuid) id: string, @Body({ schema: workMeasurementSchema }) body: Out<typeof workMeasurementSchema>) {
    await getAccessibleProject(this.prisma, m, projectId);
    await this.orders.measure(m, projectId, id, body);
    return this.orders.detail(m, projectId, id);
  }

  @Delete(':orderId/measurements/:measurementId')
  @RequirePermission('subcontracts', 'view')
  @HttpCode(204)
  async removeMeasurement(@CurrentMember() m: MemberContext, @Param('projectId', uuid) projectId: string, @Param('orderId', uuid) id: string, @Param('measurementId', uuid) measurementId: string) {
    await getAccessibleProject(this.prisma, m, projectId);
    await this.orders.removeMeasurement(m, projectId, id, measurementId);
  }

  @Post(':orderId/bills')
  @RequirePermission('subcontracts', 'create')
  async bill(@CurrentMember() m: MemberContext, @Param('projectId', uuid) projectId: string, @Param('orderId', uuid) id: string, @Body({ schema: workBillSchema }) body: Out<typeof workBillSchema>) {
    needsFinance(m, 'create');
    await getAccessibleProject(this.prisma, m, projectId);
    const billId = await this.orders.saveBill(m, projectId, id, body);
    return { ...(await this.orders.detail(m, projectId, id)), billId };
  }

  @Patch(':orderId/bills/:billId')
  @RequirePermission('subcontracts', 'edit')
  async updateBill(@CurrentMember() m: MemberContext, @Param('projectId', uuid) projectId: string, @Param('orderId', uuid) id: string, @Param('billId', uuid) billId: string, @Body({ schema: workBillSchema }) body: Out<typeof workBillSchema>) {
    needsFinance(m, 'edit');
    await getAccessibleProject(this.prisma, m, projectId);
    await this.orders.saveBill(m, projectId, id, body, billId);
    return this.orders.detail(m, projectId, id);
  }

  @Delete(':orderId/bills/:billId')
  @RequirePermission('subcontracts', 'edit')
  @HttpCode(204)
  async removeBill(@CurrentMember() m: MemberContext, @Param('projectId', uuid) projectId: string, @Param('orderId', uuid) id: string, @Param('billId', uuid) billId: string) {
    needsFinance(m, 'delete');
    await getAccessibleProject(this.prisma, m, projectId);
    await this.orders.removeBill(m, projectId, id, billId);
  }

  @Post(':orderId/bills/:billId/retention')
  @RequirePermission('subcontracts', 'edit')
  @HttpCode(200)
  async release(@CurrentMember() m: MemberContext, @Param('projectId', uuid) projectId: string, @Param('orderId', uuid) id: string, @Param('billId', uuid) billId: string, @Body({ schema: dateBody }) body: Out<typeof dateBody>) {
    needsFinance(m, 'edit');
    await getAccessibleProject(this.prisma, m, projectId);
    await this.orders.setRetentionReleased(m, projectId, id, billId, body.date);
    return this.orders.detail(m, projectId, id);
  }

  @Delete(':orderId/bills/:billId/retention')
  @RequirePermission('subcontracts', 'edit')
  @HttpCode(204)
  async hold(@CurrentMember() m: MemberContext, @Param('projectId', uuid) projectId: string, @Param('orderId', uuid) id: string, @Param('billId', uuid) billId: string) {
    needsFinance(m, 'edit');
    await getAccessibleProject(this.prisma, m, projectId);
    await this.orders.setRetentionReleased(m, projectId, id, billId, null);
  }
}
