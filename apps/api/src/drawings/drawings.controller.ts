import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  Patch,
  Post,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { z } from 'zod';
import { drawingCommentSchema, drawingReviewSchema, drawingSchema, drawingVersionSchema } from '@offsite/shared';
import { PrismaService } from '../prisma/prisma.service.js';
import { AuditService } from '../common/audit.service.js';
import { parseOrThrow } from '../common/http.js';
import { userNames } from '../common/names.js';
import { CurrentMember, hasPermission, RequirePermission, type MemberContext } from '../common/request-context.js';
import { getAccessibleProject } from '../common/project-access.js';
import { FilesService, type UploadedFileLike } from '../files/files.service.js';
import { config } from '../config.js';

const uuid = { schema: z.uuid() };
const uploadLimits = { limits: { fileSize: config.maxUploadBytes, files: 1 } };
const resolveSchema = z.object({ resolved: z.boolean() });

/** Drawings with numbered versions; each version is approved or rejected by someone with project "approve". */
@Controller('companies/:companyId/projects/:projectId/drawings')
export class DrawingsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly files: FilesService,
    private readonly audit: AuditService,
  ) {}

  @Get()
  @RequirePermission('project', 'view')
  async list(@CurrentMember() member: MemberContext, @Param('projectId', uuid) projectId: string) {
    await getAccessibleProject(this.prisma, member, projectId);
    const drawings = await this.prisma.drawing.findMany({
      where: { projectId, companyId: member.companyId, deletedAt: null },
      include: {
        versions: {
          orderBy: { version: 'desc' },
          include: { _count: { select: { comments: { where: { resolved: false } } } } },
        },
      },
      orderBy: { updatedAt: 'desc' },
    });
    const fileRows = await this.prisma.fileObject.findMany({ where: { id: { in: drawings.map((d) => d.versions[0]?.fileId).filter(Boolean) } } });
    const fileById = new Map(fileRows.map((f) => [f.id, f]));
    return drawings
      .filter((d) => d.versions.length)
      .map((d) => {
        const latest = d.versions[0];
        const file = fileById.get(latest.fileId);
        return {
          id: d.id,
          name: d.name,
          category: d.category,
          updatedAt: d.updatedAt,
          versionCount: d.versions.length,
          latest: {
            id: latest.id,
            version: latest.version,
            status: latest.status,
            openComments: latest._count.comments,
            createdAt: latest.createdAt,
            file: file ? this.files.toDto(file) : null,
          },
        };
      });
  }

  @Post()
  @RequirePermission('project', 'edit')
  @UseInterceptors(FileInterceptor('file', uploadLimits))
  async create(
    @CurrentMember() member: MemberContext,
    @Param('projectId', uuid) projectId: string,
    @UploadedFile() file: UploadedFileLike | undefined,
    @Body() raw: unknown,
  ) {
    await getAccessibleProject(this.prisma, member, projectId);
    const body = parseOrThrow(drawingSchema, raw);
    const saved = await this.files.save({ companyId: member.companyId, userId: member.userId, file, purpose: 'drawing', projectId });
    const drawing = await this.prisma.drawing.create({
      data: {
        companyId: member.companyId,
        projectId,
        name: body.name,
        category: body.category,
        createdById: member.userId,
        versions: { create: { version: 1, fileId: saved.id, notes: body.notes, createdById: member.userId } },
      },
    });
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'drawing', entityId: drawing.id, action: 'create', changes: body });
    return this.detail(member, projectId, drawing.id);
  }

  @Get(':drawingId')
  @RequirePermission('project', 'view')
  async detail(@CurrentMember() member: MemberContext, @Param('projectId', uuid) projectId: string, @Param('drawingId', uuid) drawingId: string) {
    await getAccessibleProject(this.prisma, member, projectId);
    const drawing = await this.find(member, projectId, drawingId);
    const versions = await this.prisma.drawingVersion.findMany({
      where: { drawingId },
      orderBy: { version: 'desc' },
      include: { _count: { select: { comments: true } } },
    });
    const [fileRows, names] = await Promise.all([
      this.prisma.fileObject.findMany({ where: { id: { in: versions.map((v) => v.fileId) } } }),
      userNames(this.prisma, versions.flatMap((v) => [v.createdById, v.reviewedById])),
    ]);
    const fileById = new Map(fileRows.map((f) => [f.id, f]));
    return {
      id: drawing.id,
      name: drawing.name,
      category: drawing.category,
      createdAt: drawing.createdAt,
      versions: versions.map((v) => {
        const f = fileById.get(v.fileId);
        return {
          id: v.id,
          version: v.version,
          notes: v.notes,
          status: v.status,
          reviewNote: v.reviewNote,
          reviewedAt: v.reviewedAt,
          reviewedByName: v.reviewedById ? names.get(v.reviewedById) ?? null : null,
          createdAt: v.createdAt,
          createdByName: v.createdById ? names.get(v.createdById) ?? null : null,
          commentCount: v._count.comments,
          file: f ? this.files.toDto(f) : null,
        };
      }),
    };
  }

  @Patch(':drawingId')
  @RequirePermission('project', 'edit')
  async update(
    @CurrentMember() member: MemberContext,
    @Param('projectId', uuid) projectId: string,
    @Param('drawingId', uuid) drawingId: string,
    @Body({ schema: drawingSchema.pick({ name: true, category: true }) }) body: { name: string; category: string },
  ) {
    await getAccessibleProject(this.prisma, member, projectId);
    await this.find(member, projectId, drawingId);
    await this.prisma.drawing.update({ where: { id: drawingId }, data: body });
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'drawing', entityId: drawingId, action: 'update', changes: body });
    return this.detail(member, projectId, drawingId);
  }

  @Delete(':drawingId')
  @RequirePermission('project', 'delete')
  @HttpCode(204)
  async remove(@CurrentMember() member: MemberContext, @Param('projectId', uuid) projectId: string, @Param('drawingId', uuid) drawingId: string) {
    await getAccessibleProject(this.prisma, member, projectId);
    await this.find(member, projectId, drawingId);
    await this.prisma.drawing.update({ where: { id: drawingId }, data: { deletedAt: new Date() } });
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'drawing', entityId: drawingId, action: 'delete' });
  }

  @Post(':drawingId/versions')
  @RequirePermission('project', 'edit')
  @UseInterceptors(FileInterceptor('file', uploadLimits))
  async addVersion(
    @CurrentMember() member: MemberContext,
    @Param('projectId', uuid) projectId: string,
    @Param('drawingId', uuid) drawingId: string,
    @UploadedFile() file: UploadedFileLike | undefined,
    @Body() raw: unknown,
  ) {
    await getAccessibleProject(this.prisma, member, projectId);
    await this.find(member, projectId, drawingId);
    const body = parseOrThrow(drawingVersionSchema, raw ?? {});
    const saved = await this.files.save({ companyId: member.companyId, userId: member.userId, file, purpose: 'drawing', projectId });
    const last = await this.prisma.drawingVersion.aggregate({ where: { drawingId }, _max: { version: true } });
    const version = (last._max.version ?? 0) + 1;
    await this.prisma.$transaction([
      this.prisma.drawingVersion.create({ data: { drawingId, version, fileId: saved.id, notes: body.notes, createdById: member.userId } }),
      this.prisma.drawing.update({ where: { id: drawingId }, data: { updatedAt: new Date() } }),
    ]);
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'drawing', entityId: drawingId, action: 'version', changes: { version } });
    return this.detail(member, projectId, drawingId);
  }

  @Post(':drawingId/versions/:versionId/review')
  @RequirePermission('project', 'approve')
  async review(
    @CurrentMember() member: MemberContext,
    @Param('projectId', uuid) projectId: string,
    @Param('drawingId', uuid) drawingId: string,
    @Param('versionId', uuid) versionId: string,
    @Body({ schema: drawingReviewSchema }) body: z.output<typeof drawingReviewSchema>,
  ) {
    await getAccessibleProject(this.prisma, member, projectId);
    await this.find(member, projectId, drawingId);
    const v = await this.findVersion(drawingId, versionId);
    if (v.status !== 'pending') throw new BadRequestException(`Version ${v.version} was already ${v.status}`);
    await this.prisma.drawingVersion.update({
      where: { id: versionId },
      data: { status: body.status, reviewNote: body.note, reviewedById: member.userId, reviewedAt: new Date() },
    });
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'drawing', entityId: drawingId, action: body.status, changes: { version: v.version, note: body.note } });
    return this.detail(member, projectId, drawingId);
  }

  @Get(':drawingId/versions/:versionId/comments')
  @RequirePermission('project', 'view')
  async comments(
    @CurrentMember() member: MemberContext,
    @Param('projectId', uuid) projectId: string,
    @Param('drawingId', uuid) drawingId: string,
    @Param('versionId', uuid) versionId: string,
  ) {
    await getAccessibleProject(this.prisma, member, projectId);
    await this.find(member, projectId, drawingId);
    await this.findVersion(drawingId, versionId);
    const rows = await this.prisma.drawingComment.findMany({ where: { versionId }, orderBy: { createdAt: 'asc' } });
    const names = await userNames(this.prisma, rows.map((r) => r.authorId));
    return rows.map((c, i) => ({
      id: c.id,
      number: i + 1,
      body: c.body,
      x: c.x,
      y: c.y,
      resolved: c.resolved,
      authorName: names.get(c.authorId) ?? 'Unknown',
      isMine: c.authorId === member.userId,
      createdAt: c.createdAt,
    }));
  }

  @Post(':drawingId/versions/:versionId/comments')
  @RequirePermission('project', 'view')
  async addComment(
    @CurrentMember() member: MemberContext,
    @Param('projectId', uuid) projectId: string,
    @Param('drawingId', uuid) drawingId: string,
    @Param('versionId', uuid) versionId: string,
    @Body({ schema: drawingCommentSchema }) body: z.output<typeof drawingCommentSchema>,
  ) {
    await getAccessibleProject(this.prisma, member, projectId);
    await this.find(member, projectId, drawingId);
    await this.findVersion(drawingId, versionId);
    await this.prisma.drawingComment.create({ data: { versionId, authorId: member.userId, body: body.body, x: body.x, y: body.y } });
    return this.comments(member, projectId, drawingId, versionId);
  }

  @Patch(':drawingId/versions/:versionId/comments/:commentId')
  @RequirePermission('project', 'view')
  async resolveComment(
    @CurrentMember() member: MemberContext,
    @Param('projectId', uuid) projectId: string,
    @Param('drawingId', uuid) drawingId: string,
    @Param('versionId', uuid) versionId: string,
    @Param('commentId', uuid) commentId: string,
    @Body({ schema: resolveSchema }) body: z.output<typeof resolveSchema>,
  ) {
    await getAccessibleProject(this.prisma, member, projectId);
    await this.find(member, projectId, drawingId);
    const c = await this.prisma.drawingComment.findFirst({ where: { id: commentId, versionId } });
    if (!c) throw new NotFoundException('Comment not found');
    if (c.authorId !== member.userId && !hasPermission(member, 'project', 'edit')) {
      throw new ForbiddenException('Only the author or someone who can edit the project can resolve this');
    }
    await this.prisma.drawingComment.update({ where: { id: commentId }, data: { resolved: body.resolved } });
    return this.comments(member, projectId, drawingId, versionId);
  }

  private async find(member: MemberContext, projectId: string, drawingId: string) {
    const d = await this.prisma.drawing.findFirst({ where: { id: drawingId, projectId, companyId: member.companyId, deletedAt: null } });
    if (!d) throw new NotFoundException('Drawing not found');
    return d;
  }

  private async findVersion(drawingId: string, versionId: string) {
    const v = await this.prisma.drawingVersion.findFirst({ where: { id: versionId, drawingId } });
    if (!v) throw new NotFoundException('Version not found');
    return v;
  }
}
