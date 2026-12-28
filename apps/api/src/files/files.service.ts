import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { extname } from 'node:path';
import { PrismaService } from '../prisma/prisma.service.js';
import { StorageService } from './storage.service.js';
import { config } from '../config.js';
import { detectInlineType, INLINE_EXT, otherType } from './file-type.js';

export interface UploadedFileLike {
  originalname: string;
  mimetype: string;
  size: number;
  buffer: Buffer;
}

const SIGNED_URL_TTL_S = 60 * 60; // 1 hour
const BLOCKED_EXT = new Set(['.exe', '.bat', '.cmd', '.sh', '.js', '.msi', '.com', '.scr', '.html', '.htm', '.svg']);

@Injectable()
export class FilesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
  ) {}

  private sign(id: string, exp: number) {
    return createHmac('sha256', config.jwtAccessSecret).update(`${id}.${exp}`).digest('base64url');
  }

  /** Short-lived URL (through the web app's /api proxy) that works in <img> and download links. */
  signedUrl(fileId: string, download = false) {
    const exp = Math.floor(Date.now() / 1000) + SIGNED_URL_TTL_S;
    const dl = download ? '&download=1' : '';
    return `/api/files/${fileId}/content?exp=${exp}&sig=${this.sign(fileId, exp)}${dl}`;
  }

  verifySignature(fileId: string, exp: string | undefined, sig: string | undefined) {
    const expN = Number(exp);
    if (!sig || !Number.isFinite(expN) || expN < Date.now() / 1000) return false;
    const expected = Buffer.from(this.sign(fileId, expN));
    const given = Buffer.from(sig);
    return expected.length === given.length && timingSafeEqual(expected, given);
  }

  async save(params: {
    companyId: string;
    userId: string;
    file: UploadedFileLike | undefined;
    purpose: string;
    projectId?: string | null;
    folderId?: string | null;
    imagesOnly?: boolean;
  }) {
    const { file } = params;
    if (!file) throw new BadRequestException('Choose a file to upload');
    const ext = extname(file.originalname).toLowerCase();
    if (BLOCKED_EXT.has(ext)) throw new BadRequestException('This file type is not allowed');
    // The content decides, not the type the browser sent: anyone can send any type.
    const detected = detectInlineType(file.buffer);
    if (params.imagesOnly && !/^image\/(png|jpeg|webp|gif)$/.test(detected ?? '')) {
      throw new BadRequestException('Upload a PNG, JPG, WebP or GIF image');
    }
    if (!detected && INLINE_EXT.has(ext)) throw new BadRequestException("This file isn't a valid image or PDF");
    const mimeType = detected ?? otherType(file.mimetype);
    const id = randomUUID();
    const storageKey = `${params.companyId}/${id}${ext}`;
    await this.storage.put(storageKey, file.buffer, mimeType);
    const row = await this.prisma.fileObject.create({
      data: {
        id,
        companyId: params.companyId,
        projectId: params.projectId ?? null,
        folderId: params.folderId ?? null,
        originalName: file.originalname.slice(0, 255),
        storageKey,
        mimeType,
        sizeBytes: file.size,
        purpose: params.purpose,
        createdById: params.userId,
      },
    });
    return this.toDto(row);
  }

  async openForDownload(fileId: string) {
    const row = await this.prisma.fileObject.findFirst({ where: { id: fileId, deletedAt: null } });
    if (!row) throw new NotFoundException('File not found');
    return { row, stream: await this.storage.read(row.storageKey) };
  }

  toDto(f: { id: string; originalName: string; mimeType: string; sizeBytes: number; createdAt: Date; folderId: string | null; createdById: string | null }) {
    return {
      id: f.id,
      name: f.originalName,
      mimeType: f.mimeType,
      sizeBytes: f.sizeBytes,
      folderId: f.folderId,
      createdAt: f.createdAt,
      createdById: f.createdById,
      url: this.signedUrl(f.id),
      downloadUrl: this.signedUrl(f.id, true),
    };
  }
}
