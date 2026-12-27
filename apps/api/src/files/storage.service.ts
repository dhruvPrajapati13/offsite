import { Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { LocalDisk, S3Disk, StorageDisk, StorageFileNotFoundError } from '@nestjs/storage';
import type { Readable } from 'node:stream';
import { config } from '../config.js';

/** The disk STORAGE_DRIVER picks: a folder on this server, or an S3-compatible bucket (needed with more than one server). */
export function createDisk(driver: string = config.storage.driver): StorageDisk {
  if (driver === 'local') return new LocalDisk({ root: config.uploadDir });
  if (driver !== 's3') throw new Error(`STORAGE_DRIVER must be "local" or "s3" (got "${driver}")`);
  const { bucket, region, endpoint, forcePathStyle } = config.storage.s3;
  if (!bucket) throw new Error('S3_BUCKET is required when STORAGE_DRIVER is "s3"');
  // Credentials come from AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY.
  return new S3Disk({ bucket, region, ...(endpoint ? { endpoint } : {}), forcePathStyle, timeout: '60s' });
}

/** Where uploaded files live. Files are private: people reach them through signed links to this API. */
@Injectable()
export class StorageService {
  private backend?: StorageDisk;

  // LocalDisk creates directories in its constructor. File storage must not block API startup.
  private get disk(): StorageDisk {
    if (config.storage.driver === 'local' && process.env.VERCEL === '1' && process.env.VERCEL_ENV !== 'development') {
      throw new ServiceUnavailableException('File storage is not configured for this deployment.');
    }
    return (this.backend ??= createDisk());
  }

  async put(key: string, data: Buffer, contentType?: string) {
    await this.disk.put(key, data, { contentLength: data.length, ...(contentType ? { contentType } : {}) });
  }

  async read(key: string): Promise<Readable> {
    try {
      return (await this.disk.get(key)).body;
    } catch (e) {
      if (e instanceof StorageFileNotFoundError) throw new NotFoundException('File not found');
      throw e;
    }
  }

  async remove(key: string) {
    await this.disk.delete(key);
  }
}
