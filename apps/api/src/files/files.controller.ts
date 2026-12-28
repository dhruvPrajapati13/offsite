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
  Query,
  Res,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { z } from 'zod';
import { folderSchema } from '@offsite/shared';
import { PrismaService } from '../prisma/prisma.service.js';
import { OwnTransactions } from '../common/unit-of-work.interceptor.js';
import { AuditService } from '../common/audit.service.js';
import { CurrentMember, Public, RequirePermission, type MemberContext } from '../common/request-context.js';
import { getAccessibleProject } from '../common/project-access.js';
import { FilesService, type UploadedFileLike } from './files.service.js';
import { config } from '../config.js';
import { DOWNLOAD_TYPE, INLINE_TYPES } from './file-type.js';

const uuid = { schema: z.uuid() };
const uploadLimits = { limits: { fileSize: config.maxUploadBytes, files: 1 } };

@Controller()
export class FilesController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly files: FilesService,
    private readonly audit: AuditService,
  ) {}

  /** Serves file bytes for a signed URL (used by <img> and download links). */
  @Public()
  @Get('files/:fileId/content')
  async content(
    @Param('fileId', uuid) fileId: string,
    @Query('exp') exp: string | undefined,
    @Query('sig') sig: string | undefined,
    @Query('download') download: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    if (!this.files.verifySignature(fileId, exp, sig)) throw new ForbiddenException('This link has expired');
    const { row, stream } = await this.files.openForDownload(fileId);
    // Anything else is only downloaded, as plain bytes, so an uploaded page or script can never run on our address.
    const inline = INLINE_TYPES.has(row.mimeType);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, max-age=3000');
    return new StreamableFile(stream, {
      type: inline ? row.mimeType : DOWNLOAD_TYPE,
      length: row.sizeBytes,
      disposition: `${inline && !download ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(row.originalName)}`,
    });
  }

  // ---------- Project files ----------

  @Get('companies/:companyId/projects/:projectId/files')
  @RequirePermission('project', 'view')
  async list(
    @CurrentMember() member: MemberContext,
    @Param('projectId', uuid) projectId: string,
    @Query('folderId', { schema: z.uuid().optional() }) folderId?: string,
  ) {
    await getAccessibleProject(this.prisma, member, projectId);
    const scope = { companyId: member.companyId, projectId, deletedAt: null };
    const breadcrumb: { id: string; name: string }[] = [];
    if (folderId) {
      let cursor: string | null = folderId;
      while (cursor) {
        const f: { id: string; name: string; parentId: string | null } | null = await this.prisma.folder.findFirst({
          where: { ...scope, id: cursor },
          select: { id: true, name: true, parentId: true },
        });
        if (!f) throw new NotFoundException('Folder not found');
        breadcrumb.unshift({ id: f.id, name: f.name });
        cursor = f.parentId;
      }
    }
    const [folders, files] = await Promise.all([
      this.prisma.folder.findMany({
        where: { ...scope, parentId: folderId ?? null },
        orderBy: { name: 'asc' },
        include: { _count: { select: { files: { where: { deletedAt: null } } } } },
      }),
      this.prisma.fileObject.findMany({
        where: { ...scope, folderId: folderId ?? null, purpose: 'project_file' },
        orderBy: { createdAt: 'desc' },
      }),
    ]);
    const creatorIds = [...new Set(files.map((f) => f.createdById).filter(Boolean))] as string[];
    const users = await this.prisma.user.findMany({ where: { id: { in: creatorIds } }, select: { id: true, name: true } });
    const nameById = new Map(users.map((u) => [u.id, u.name]));
    return {
      breadcrumb,
      folders: folders.map((f) => ({ id: f.id, name: f.name, fileCount: f._count.files, createdAt: f.createdAt })),
      files: files.map((f) => ({ ...this.files.toDto(f), createdByName: f.createdById ? nameById.get(f.createdById) ?? null : null })),
    };
  }

  @Post('companies/:companyId/projects/:projectId/folders')
  @RequirePermission('project', 'edit')
  async createFolder(
    @CurrentMember() member: MemberContext,
    @Param('projectId', uuid) projectId: string,
    @Body({ schema: folderSchema }) body: z.output<typeof folderSchema>,
  ) {
    await getAccessibleProject(this.prisma, member, projectId);
    if (body.parentId) await this.findFolder(member, projectId, body.parentId);
    const folder = await this.prisma.folder.create({
      data: { companyId: member.companyId, projectId, parentId: body.parentId, name: body.name, createdById: member.userId },
    });
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'folder', entityId: folder.id, action: 'create', changes: body });
    return folder;
  }

  @Patch('companies/:companyId/projects/:projectId/folders/:folderId')
  @RequirePermission('project', 'edit')
  async renameFolder(
    @CurrentMember() member: MemberContext,
    @Param('projectId', uuid) projectId: string,
    @Param('folderId', uuid) folderId: string,
    @Body({ schema: folderSchema.pick({ name: true }) }) body: { name: string },
  ) {
    await getAccessibleProject(this.prisma, member, projectId);
    await this.findFolder(member, projectId, folderId);
    return this.prisma.folder.update({ where: { id: folderId }, data: { name: body.name } });
  }

  @Delete('companies/:companyId/projects/:projectId/folders/:folderId')
  @RequirePermission('project', 'delete')
  @HttpCode(204)
  async deleteFolder(
    @CurrentMember() member: MemberContext,
    @Param('projectId', uuid) projectId: string,
    @Param('folderId', uuid) folderId: string,
  ) {
    await getAccessibleProject(this.prisma, member, projectId);
    await this.findFolder(member, projectId, folderId);
    const [subfolders, files] = await Promise.all([
      this.prisma.folder.count({ where: { parentId: folderId, deletedAt: null } }),
      this.prisma.fileObject.count({ where: { folderId, deletedAt: null } }),
    ]);
    if (subfolders || files) throw new BadRequestException('Empty the folder before deleting it');
    await this.prisma.folder.update({ where: { id: folderId }, data: { deletedAt: new Date() } });
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'folder', entityId: folderId, action: 'delete' });
  }

  @Post('companies/:companyId/projects/:projectId/files')
  @RequirePermission('project', 'edit')
  @OwnTransactions()
  @UseInterceptors(FileInterceptor('file', uploadLimits))
  async upload(
    @CurrentMember() member: MemberContext,
    @Param('projectId', uuid) projectId: string,
    @UploadedFile() file: UploadedFileLike | undefined,
    @Body() body: { folderId?: string },
  ) {
    await getAccessibleProject(this.prisma, member, projectId);
    const folderId = body?.folderId || null;
    if (folderId) {
      if (!z.uuid().safeParse(folderId).success) throw new BadRequestException('Invalid folder');
      await this.findFolder(member, projectId, folderId);
    }
    const saved = await this.files.save({
      companyId: member.companyId,
      userId: member.userId,
      file,
      purpose: 'project_file',
      projectId,
      folderId,
    });
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'file', entityId: saved.id, action: 'upload', changes: { name: saved.name, projectId } });
    return saved;
  }

  /**
   * Uploads a photo or document to attach to a to-do, comment, progress entry or transaction.
   * The file stays unattached until the record that uses it is saved.
   */
  @Post('companies/:companyId/projects/:projectId/attachments')
  @RequirePermission('project', 'view')
  @OwnTransactions()
  @UseInterceptors(FileInterceptor('file', uploadLimits))
  async uploadAttachment(
    @CurrentMember() member: MemberContext,
    @Param('projectId', uuid) projectId: string,
    @UploadedFile() file: UploadedFileLike | undefined,
  ) {
    await getAccessibleProject(this.prisma, member, projectId);
    return this.files.save({ companyId: member.companyId, userId: member.userId, file, purpose: 'attachment', projectId });
  }

  /** Same as the project upload, for records not tied to a project (office expenses, payment requests, leave). */
  @Post('companies/:companyId/attachments')
  @OwnTransactions()
  @UseInterceptors(FileInterceptor('file', uploadLimits))
  async uploadCompanyAttachment(@CurrentMember() member: MemberContext, @UploadedFile() file: UploadedFileLike | undefined) {
    return this.files.save({ companyId: member.companyId, userId: member.userId, file, purpose: 'attachment', projectId: null });
  }

  @Delete('companies/:companyId/projects/:projectId/files/:fileId')
  @RequirePermission('project', 'delete')
  @HttpCode(204)
  async deleteFile(
    @CurrentMember() member: MemberContext,
    @Param('projectId', uuid) projectId: string,
    @Param('fileId', uuid) fileId: string,
  ) {
    await getAccessibleProject(this.prisma, member, projectId);
    const file = await this.prisma.fileObject.findFirst({
      where: { id: fileId, companyId: member.companyId, projectId, deletedAt: null },
    });
    if (!file) throw new NotFoundException('File not found');
    await this.prisma.fileObject.update({ where: { id: fileId }, data: { deletedAt: new Date() } });
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'file', entityId: fileId, action: 'delete', changes: { name: file.originalName } });
  }

  private async findFolder(member: MemberContext, projectId: string, folderId: string) {
    const folder = await this.prisma.folder.findFirst({
      where: { id: folderId, companyId: member.companyId, projectId, deletedAt: null },
    });
    if (!folder) throw new NotFoundException('Folder not found');
    return folder;
  }
}
