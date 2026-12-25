import { BadRequestException, Body, Controller, Delete, Get, HttpCode, NotFoundException, Param, Patch, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { materialCategorySchema, materialListQuerySchema, materialSchema } from '@offsite/shared';
import { PrismaService } from '../prisma/prisma.service.js';
import { claimVersion } from '../common/unit-of-work.js';
import { AuditService } from '../common/audit.service.js';
import { CurrentMember, RequirePermission, type MemberContext } from '../common/request-context.js';
import { MATERIAL_SELECT } from './common.js';

const uuid = { schema: z.uuid() };
type CategoryBody = z.output<typeof materialCategorySchema>;
type MaterialBody = z.output<typeof materialSchema>;

/** The company's material library: categories and materials (Library page and the material pickers). */
@Controller('companies/:companyId')
export class MaterialLibraryController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  @Get('material-categories')
  @RequirePermission('project', 'view')
  async categories(@CurrentMember() member: MemberContext) {
    const rows = await this.prisma.materialCategory.findMany({
      where: { companyId: member.companyId, deletedAt: null },
      orderBy: { name: 'asc' },
      include: { _count: { select: { materials: { where: { deletedAt: null } } } } },
    });
    return rows.map((r) => ({ id: r.id, name: r.name, materialCount: r._count.materials }));
  }

  @Post('material-categories')
  @RequirePermission('project', 'edit')
  async createCategory(@CurrentMember() member: MemberContext, @Body({ schema: materialCategorySchema }) body: CategoryBody) {
    await this.assertUniqueCategory(member, body.name);
    const row = await this.prisma.materialCategory.create({ data: { companyId: member.companyId, name: body.name } });
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'material_category', entityId: row.id, action: 'create', changes: body });
    return { id: row.id, name: row.name, materialCount: 0 };
  }

  @Patch('material-categories/:id')
  @RequirePermission('project', 'edit')
  async updateCategory(@CurrentMember() member: MemberContext, @Param('id', uuid) id: string, @Body({ schema: materialCategorySchema }) body: CategoryBody) {
    await this.findCategory(member, id);
    await this.assertUniqueCategory(member, body.name, id);
    await this.prisma.materialCategory.update({ where: { id }, data: { name: body.name } });
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'material_category', entityId: id, action: 'update', changes: body });
    return { id, name: body.name };
  }

  @Delete('material-categories/:id')
  @RequirePermission('project', 'edit')
  @HttpCode(204)
  async deleteCategory(@CurrentMember() member: MemberContext, @Param('id', uuid) id: string) {
    await this.findCategory(member, id);
    const used = await this.prisma.material.count({ where: { categoryId: id, deletedAt: null } });
    if (used) throw new BadRequestException(`${used} material${used === 1 ? ' is' : 's are'} in this category; move or delete them first`);
    await this.prisma.materialCategory.update({ where: { id }, data: { deletedAt: new Date() } });
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'material_category', entityId: id, action: 'delete' });
  }

  @Get('materials')
  @RequirePermission('project', 'view')
  async materials(@CurrentMember() member: MemberContext, @Query({ schema: materialListQuerySchema }) q: z.output<typeof materialListQuerySchema>) {
    const rows = await this.prisma.material.findMany({
      where: {
        companyId: member.companyId,
        deletedAt: null,
        ...(q.categoryId ? { categoryId: q.categoryId } : {}),
        ...(q.search ? { name: { contains: q.search, mode: 'insensitive' as const } } : {}),
      },
      select: MATERIAL_SELECT,
    });
    return rows.sort((a, b) => (a.category?.name ?? '~').localeCompare(b.category?.name ?? '~') || a.name.localeCompare(b.name));
  }

  @Post('materials')
  @RequirePermission('project', 'edit')
  async createMaterial(@CurrentMember() member: MemberContext, @Body({ schema: materialSchema }) body: MaterialBody) {
    await this.assertRefs(member, body);
    const row = await this.prisma.material.create({
      data: { companyId: member.companyId, ...body, createdById: member.userId },
      select: MATERIAL_SELECT,
    });
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'material', entityId: row.id, action: 'create', changes: body });
    return row;
  }

  @Patch('materials/:id')
  @RequirePermission('project', 'edit')
  async updateMaterial(@CurrentMember() member: MemberContext, @Param('id', uuid) id: string, @Body({ schema: materialSchema }) body: MaterialBody) {
    await this.findMaterial(member, id);
    await this.assertRefs(member, body, id);
    await claimVersion(this.prisma, 'material', id);
    const row = await this.prisma.material.update({ where: { id }, data: body, select: MATERIAL_SELECT });
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'material', entityId: id, action: 'update', changes: body });
    return row;
  }

  /** Soft delete: entries already made keep showing the material. */
  @Delete('materials/:id')
  @RequirePermission('project', 'edit')
  @HttpCode(204)
  async deleteMaterial(@CurrentMember() member: MemberContext, @Param('id', uuid) id: string) {
    await this.findMaterial(member, id);
    await this.prisma.material.update({ where: { id }, data: { deletedAt: new Date() } });
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'material', entityId: id, action: 'delete' });
  }

  private async findCategory(member: MemberContext, id: string) {
    const row = await this.prisma.materialCategory.findFirst({ where: { id, companyId: member.companyId, deletedAt: null } });
    if (!row) throw new NotFoundException('Category not found');
    return row;
  }

  private async findMaterial(member: MemberContext, id: string) {
    const row = await this.prisma.material.findFirst({ where: { id, companyId: member.companyId, deletedAt: null } });
    if (!row) throw new NotFoundException('Material not found');
    return row;
  }

  private async assertUniqueCategory(member: MemberContext, name: string, exceptId?: string) {
    const dup = await this.prisma.materialCategory.count({
      where: { companyId: member.companyId, deletedAt: null, name: { equals: name, mode: 'insensitive' }, ...(exceptId ? { id: { not: exceptId } } : {}) },
    });
    if (dup) throw new BadRequestException({ message: `“${name}” is already a category`, errors: [{ path: 'name', message: 'Already a category' }] });
  }

  private async assertRefs(member: MemberContext, body: MaterialBody, exceptId?: string) {
    if (body.categoryId) await this.findCategory(member, body.categoryId);
    const dup = await this.prisma.material.count({
      where: { companyId: member.companyId, deletedAt: null, name: { equals: body.name, mode: 'insensitive' }, ...(exceptId ? { id: { not: exceptId } } : {}) },
    });
    if (dup) throw new BadRequestException({ message: `“${body.name}” is already in the library`, errors: [{ path: 'name', message: 'Already in the library' }] });
  }
}
