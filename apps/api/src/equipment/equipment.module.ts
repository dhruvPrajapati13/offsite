import { Body, Controller, Delete, Get, HttpCode, Module, Param, Patch, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { equipmentActiveSchema, equipmentDocumentSchema, equipmentMoveSchema, equipmentReadingSchema, equipmentSchema, equipmentServiceSchema } from '@offsite/shared';
import { CurrentMember, RequirePermission, type MemberContext } from '../common/request-context.js';
import { EquipmentService } from './equipment.service.js';

const uuid = { schema: z.uuid() };
const listQuery = z.object({ projectId: z.uuid().optional(), active: z.enum(['true', 'false']).optional() });
type Out<T extends z.ZodType> = z.output<T>;

@Controller('companies/:companyId/equipment')
export class EquipmentController {
  constructor(private readonly equipment: EquipmentService) {}

  @Get()
  @RequirePermission('equipment', 'view')
  list(@CurrentMember() m: MemberContext, @Query({ schema: listQuery }) q: Out<typeof listQuery>) {
    return this.equipment.list(m, { projectId: q.projectId, active: q.active === undefined ? undefined : q.active === 'true' });
  }

  @Post()
  @RequirePermission('equipment', 'create')
  async create(@CurrentMember() m: MemberContext, @Body({ schema: equipmentSchema }) body: Out<typeof equipmentSchema>) {
    return this.equipment.detail(m, await this.equipment.create(m, body));
  }

  @Get(':id')
  @RequirePermission('equipment', 'view')
  detail(@CurrentMember() m: MemberContext, @Param('id', uuid) id: string) {
    return this.equipment.detail(m, id);
  }

  /** Changing the register needs more than recording readings, which Supervisors do. */
  @Patch(':id')
  @RequirePermission('equipment', 'create')
  async update(@CurrentMember() m: MemberContext, @Param('id', uuid) id: string, @Body({ schema: equipmentSchema }) body: Out<typeof equipmentSchema>) {
    await this.equipment.update(m, id, body);
    return this.equipment.detail(m, id);
  }

  @Post(':id/active')
  @RequirePermission('equipment', 'create')
  @HttpCode(200)
  async active(@CurrentMember() m: MemberContext, @Param('id', uuid) id: string, @Body({ schema: equipmentActiveSchema }) body: Out<typeof equipmentActiveSchema>) {
    await this.equipment.setActive(m, id, body.active);
    return this.equipment.detail(m, id);
  }

  @Delete(':id')
  @RequirePermission('equipment', 'delete')
  @HttpCode(204)
  remove(@CurrentMember() m: MemberContext, @Param('id', uuid) id: string) {
    return this.equipment.remove(m, id);
  }

  @Post(':id/moves')
  @RequirePermission('equipment', 'create')
  async move(@CurrentMember() m: MemberContext, @Param('id', uuid) id: string, @Body({ schema: equipmentMoveSchema }) body: Out<typeof equipmentMoveSchema>) {
    await this.equipment.move(m, id, body);
    return { ok: true };
  }

  @Post(':id/readings')
  @RequirePermission('equipment', 'edit')
  async reading(@CurrentMember() m: MemberContext, @Param('id', uuid) id: string, @Body({ schema: equipmentReadingSchema }) body: Out<typeof equipmentReadingSchema>) {
    await this.equipment.addReading(m, id, body);
    return this.equipment.detail(m, id);
  }

  @Delete(':id/readings/:readingId')
  @RequirePermission('equipment', 'edit')
  @HttpCode(204)
  removeReading(@CurrentMember() m: MemberContext, @Param('id', uuid) id: string, @Param('readingId', uuid) readingId: string) {
    return this.equipment.removeReading(m, id, readingId);
  }

  @Post(':id/documents')
  @RequirePermission('equipment', 'create')
  async document(@CurrentMember() m: MemberContext, @Param('id', uuid) id: string, @Body({ schema: equipmentDocumentSchema }) body: Out<typeof equipmentDocumentSchema>) {
    await this.equipment.addDocument(m, id, body);
    return this.equipment.detail(m, id);
  }

  @Delete(':id/documents/:documentId')
  @RequirePermission('equipment', 'create')
  @HttpCode(204)
  removeDocument(@CurrentMember() m: MemberContext, @Param('id', uuid) id: string, @Param('documentId', uuid) documentId: string) {
    return this.equipment.removeDocument(m, id, documentId);
  }

  @Post(':id/services')
  @RequirePermission('equipment', 'edit')
  async service(@CurrentMember() m: MemberContext, @Param('id', uuid) id: string, @Body({ schema: equipmentServiceSchema }) body: Out<typeof equipmentServiceSchema>) {
    await this.equipment.addService(m, id, body);
    return this.equipment.detail(m, id);
  }
}

/** Register of owned and rented equipment, readings, fuel, papers and service. */
@Module({ controllers: [EquipmentController], providers: [EquipmentService] })
export class EquipmentModule {}
