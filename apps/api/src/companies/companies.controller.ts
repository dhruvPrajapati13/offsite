import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Put,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { z } from 'zod';
import { createCompanySchema, updateCompanySchema, workflowControlsSchema } from '@offsite/shared';
import { PrismaService } from '../prisma/prisma.service.js';
import { claimVersion } from '../common/unit-of-work.js';
import { OwnTransactions } from '../common/unit-of-work.interceptor.js';
import { WorkflowService } from '../common/workflow.service.js';
import { AuditService } from '../common/audit.service.js';
import {
  CurrentMember,
  CurrentUser,
  RequireAdmin,
  RequirePermission,
  type AuthUser,
  type MemberContext,
} from '../common/request-context.js';
import { FilesService, type UploadedFileLike } from '../files/files.service.js';
import { createCompanyWithOwner } from './company-setup.js';

const ASSET_FIELDS = { logo: 'logoFileId', signature: 'signatureFileId', stamp: 'stampFileId' } as const;
const assetKind = { schema: z.enum(['logo', 'signature', 'stamp']) };

@Controller('companies')
export class CompaniesController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly files: FilesService,
    private readonly audit: AuditService,
    private readonly workflow: WorkflowService,
  ) {}

  /** A signed-in user creates another company and becomes its Admin. */
  @Post()
  async create(@CurrentUser() user: AuthUser, @Body({ schema: createCompanySchema }) body: { name: string }) {
    const { company } = await this.prisma.$transaction((tx) =>
      createCompanyWithOwner(tx, { name: body.name, ownerUserId: user.id }),
    );
    return { id: company.id, name: company.name };
  }

  @Get(':companyId')
  async get(@CurrentMember() member: MemberContext) {
    const c = await this.prisma.company.findUniqueOrThrow({
      where: { id: member.companyId },
      include: { _count: { select: { members: { where: { status: 'active' } } } } },
    });
    return {
      id: c.id,
      version: c.version,
      name: c.name,
      phone: c.phone,
      email: c.email,
      address: c.address,
      gstin: c.gstin,
      pan: c.pan,
      seatLimit: c.seatLimit,
      seatsUsed: c._count.members,
      logoUrl: c.logoFileId ? this.files.signedUrl(c.logoFileId) : null,
      signatureUrl: c.signatureFileId ? this.files.signedUrl(c.signatureFileId) : null,
      stampUrl: c.stampFileId ? this.files.signedUrl(c.stampFileId) : null,
    };
  }

  @Patch(':companyId')
  @RequirePermission('settings', 'edit')
  async update(
    @CurrentMember() member: MemberContext,
    @Body({ schema: updateCompanySchema }) body: z.output<typeof updateCompanySchema>,
  ) {
    await claimVersion(this.prisma, 'company', member.companyId);
    await this.prisma.company.update({ where: { id: member.companyId }, data: body });
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'company', entityId: member.companyId, action: 'update', changes: body });
    return this.get(member);
  }

  /** Every member's forms follow these; only an Admin sets them. */
  @Get(':companyId/workflow-controls')
  controls(@CurrentMember() member: MemberContext) {
    return this.workflow.controls(member.companyId);
  }

  @Put(':companyId/workflow-controls')
  @RequireAdmin()
  async setControls(@CurrentMember() member: MemberContext, @Body({ schema: workflowControlsSchema }) body: z.output<typeof workflowControlsSchema>) {
    await this.prisma.company.update({ where: { id: member.companyId }, data: { controls: body } });
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'workflow_controls', entityId: member.companyId, action: 'update', changes: body });
    return body;
  }

  @Post(':companyId/assets/:kind')
  @RequirePermission('settings', 'edit')
  @OwnTransactions()
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 5 * 1024 * 1024, files: 1 } }))
  async uploadAsset(
    @CurrentMember() member: MemberContext,
    @Param('kind', assetKind) kind: keyof typeof ASSET_FIELDS,
    @UploadedFile() file: UploadedFileLike | undefined,
  ) {
    const saved = await this.files.save({
      companyId: member.companyId,
      userId: member.userId,
      file,
      purpose: `company_${kind}`,
      imagesOnly: true,
    });
    await this.prisma.company.update({ where: { id: member.companyId }, data: { [ASSET_FIELDS[kind]]: saved.id } });
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'company', entityId: member.companyId, action: `upload_${kind}` });
    return this.get(member);
  }

  @Delete(':companyId/assets/:kind')
  @RequirePermission('settings', 'edit')
  @HttpCode(204)
  async removeAsset(
    @CurrentMember() member: MemberContext,
    @Param('kind', assetKind) kind: keyof typeof ASSET_FIELDS,
  ) {
    await this.prisma.company.update({ where: { id: member.companyId }, data: { [ASSET_FIELDS[kind]]: null } });
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'company', entityId: member.companyId, action: `remove_${kind}` });
  }
}
