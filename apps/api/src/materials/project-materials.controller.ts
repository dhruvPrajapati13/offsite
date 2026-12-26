import { Body, Controller, Get, NotFoundException, Param, Post, Put, Query, Res, StreamableFile } from '@nestjs/common';
import type { Response } from 'express';
import ExcelJS from 'exceljs';
import { z } from 'zod';
import { addProjectMaterialsSchema, estimateSchema, materialListQuerySchema, STOCK_IN_TYPES, type MaterialEntryType } from '@offsite/shared';
import { PrismaService } from '../prisma/prisma.service.js';
import { AuditService } from '../common/audit.service.js';
import { isoDate } from '../common/assert.js';
import { CurrentMember, RequirePermission, type MemberContext } from '../common/request-context.js';
import { getAccessibleProject } from '../common/project-access.js';
import { MATERIAL_SELECT } from './common.js';
import { StockService } from './stock.service.js';
import { entryCounterpart, entryNames, openRequestLines, pendingTransfers } from './queries.js';

const uuid = { schema: z.uuid() };
type ListQuery = z.output<typeof materialListQuerySchema>;

/** The project's Material tab: materials grouped by category with estimate, received and stock; one material's history. */
@Controller('companies/:companyId/projects/:projectId/materials')
export class ProjectMaterialsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly stock: StockService,
    private readonly audit: AuditService,
  ) {}

  @Get()
  @RequirePermission('project', 'view')
  async list(@CurrentMember() member: MemberContext, @Param('projectId', uuid) projectId: string, @Query({ schema: materialListQuerySchema }) q: ListQuery) {
    await getAccessibleProject(this.prisma, member, projectId);
    const [rows, levels, transfers, openLines, pendingLines] = await Promise.all([
      this.rows(projectId, q),
      this.stock.levels(projectId),
      pendingTransfers(this.prisma, member.companyId, projectId),
      openRequestLines(this.prisma, member.companyId, projectId),
      this.prisma.materialRequestLine.count({ where: { request: { companyId: member.companyId, projectId, status: 'pending', deletedAt: null } } }),
    ]);
    const groups = new Map<string, { category: { id: string; name: string } | null; items: unknown[] }>();
    for (const r of rows) {
      const key = r.material.category?.id ?? '';
      const g = groups.get(key) ?? { category: r.material.category, items: [] };
      const s = this.stock.level(levels, r.material.id);
      g.items.push({ material: r.material, estimated: Number(r.estimatedQty), received: s.stockIn, stockOut: s.stockOut, stock: s.stock });
      groups.set(key, g);
    }
    return {
      groups: [...groups.values()].sort((a, b) => (a.category?.name ?? '~').localeCompare(b.category?.name ?? '~')),
      counts: { pendingReceive: transfers.length + openLines.length, pendingRequests: pendingLines },
    };
  }

  @Post()
  @RequirePermission('project', 'edit')
  async add(
    @CurrentMember() member: MemberContext,
    @Param('projectId', uuid) projectId: string,
    @Body({ schema: addProjectMaterialsSchema }) body: z.output<typeof addProjectMaterialsSchema>,
  ) {
    await getAccessibleProject(this.prisma, member, projectId);
    await this.stock.assertMaterials(this.prisma, member.companyId, body.materialIds, 'materialIds');
    await this.stock.ensureOnProject(this.prisma, projectId, body.materialIds);
    return { added: body.materialIds.length };
  }

  @Get('export')
  @RequirePermission('project', 'view')
  async export(@CurrentMember() member: MemberContext, @Param('projectId', uuid) projectId: string, @Res({ passthrough: true }) res: Response) {
    const project = await getAccessibleProject(this.prisma, member, projectId);
    const [rows, levels] = await Promise.all([this.rows(projectId, {}), this.stock.levels(projectId)]);
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Materials');
    ws.columns = [
      { header: 'Category', key: 'category', width: 24 },
      { header: 'Material', key: 'material', width: 32 },
      { header: 'Unit', key: 'unit', width: 10 },
      { header: 'Estimated', key: 'estimated', width: 12 },
      { header: 'Received', key: 'received', width: 12 },
      { header: 'Used', key: 'used', width: 12 },
      { header: 'Wastage', key: 'wastage', width: 12 },
      { header: 'Transferred out', key: 'transferOut', width: 16 },
      { header: 'Returned', key: 'returned', width: 12 },
      { header: 'Sold', key: 'sold', width: 12 },
      { header: 'Current stock', key: 'stock', width: 14 },
    ];
    ws.getRow(1).font = { bold: true };
    for (const r of rows) {
      const s = this.stock.level(levels, r.material.id);
      ws.addRow({
        category: r.material.category?.name ?? 'Uncategorised',
        material: r.material.name,
        unit: r.material.unit,
        estimated: Number(r.estimatedQty),
        received: s.stockIn,
        used: s.used,
        wastage: s.wastage,
        transferOut: s.transferOut,
        returned: s.returned,
        sold: s.sold,
        stock: s.stock,
      });
    }
    const buffer = Buffer.from(await wb.xlsx.writeBuffer());
    res.setHeader('Cache-Control', 'no-store');
    return new StreamableFile(buffer, {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      disposition: `attachment; filename="materials-${project.name.replace(/[^\w-]+/g, '-').slice(0, 40)}.xlsx"`,
    });
  }

  @Get(':materialId')
  @RequirePermission('project', 'view')
  async detail(@CurrentMember() member: MemberContext, @Param('projectId', uuid) projectId: string, @Param('materialId', uuid) materialId: string) {
    await getAccessibleProject(this.prisma, member, projectId);
    const material = await this.prisma.material.findFirst({ where: { id: materialId, companyId: member.companyId }, select: MATERIAL_SELECT });
    if (!material) throw new NotFoundException('Material not found');
    const [pm, levels, lines] = await Promise.all([
      this.prisma.projectMaterial.findUnique({ where: { projectId_materialId: { projectId, materialId } } }),
      this.stock.levels(projectId, { materialIds: [materialId] }),
      this.prisma.materialEntryLine.findMany({
        where: { materialId, entry: { projectId, deletedAt: null } },
        include: { entry: true },
        orderBy: [{ entry: { date: 'desc' } }, { entry: { createdAt: 'desc' } }],
      }),
    ]);
    const names = await entryNames(this.prisma, lines.map((l) => l.entry));
    const s = this.stock.level(levels, materialId);
    return {
      material,
      estimated: pm ? Number(pm.estimatedQty) : 0,
      stockIn: s.stockIn,
      stockOut: s.stockOut,
      stock: s.stock,
      levels: s,
      entries: lines.map((l) => {
        const q = Number(l.quantity) - Number(l.defectQty);
        return {
          id: l.entry.id,
          lineId: l.id,
          type: l.entry.type,
          number: l.entry.number,
          date: isoDate(l.entry.date),
          counterpart: entryCounterpart(l.entry, names),
          quantity: STOCK_IN_TYPES.includes(l.entry.type as MaterialEntryType) ? q : -q,
          defectQty: Number(l.defectQty),
        };
      }),
    };
  }

  @Put(':materialId/estimate')
  @RequirePermission('project', 'edit')
  async estimate(
    @CurrentMember() member: MemberContext,
    @Param('projectId', uuid) projectId: string,
    @Param('materialId', uuid) materialId: string,
    @Body({ schema: estimateSchema }) body: z.output<typeof estimateSchema>,
  ) {
    await getAccessibleProject(this.prisma, member, projectId);
    await this.stock.assertMaterials(this.prisma, member.companyId, [materialId], 'materialId');
    await this.prisma.projectMaterial.upsert({
      where: { projectId_materialId: { projectId, materialId } },
      create: { projectId, materialId, estimatedQty: body.estimatedQty },
      update: { estimatedQty: body.estimatedQty },
    });
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'project_material', entityId: materialId, action: 'estimate', changes: { projectId, ...body } });
    return { estimated: body.estimatedQty };
  }

  private rows(projectId: string, q: ListQuery) {
    return this.prisma.projectMaterial.findMany({
      where: {
        projectId,
        material: {
          deletedAt: null,
          ...(q.categoryId ? { categoryId: q.categoryId } : {}),
          ...(q.search ? { name: { contains: q.search, mode: 'insensitive' as const } } : {}),
        },
      },
      include: { material: { select: MATERIAL_SELECT } },
      orderBy: { material: { name: 'asc' } },
    });
  }
}
