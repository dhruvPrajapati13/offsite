/**
 * Copies uploaded files from UPLOAD_DIR to the S3 bucket, before switching STORAGE_DRIVER to "s3":
 *   pnpm --filter api run storage:copy
 * Reads S3_* and the AWS credentials from the environment. Nothing is deleted, and files already there with the same size
 * are skipped, so it can be run again (once more after switching, for files uploaded in between).
 */
import { PrismaPg } from '@prisma/adapter-pg';
import { config } from '../src/config.js';
import { createDisk } from '../src/files/storage.service.js';
import { copyUploads } from '../src/files/copy-uploads.js';
import { PrismaClient } from '../src/generated/prisma/client.js';

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: config.databaseUrl }) });
try {
  const files = await prisma.fileObject.findMany({ select: { storageKey: true, mimeType: true, sizeBytes: true } });
  const done = await copyUploads(files, createDisk('local'), createDisk('s3'));
  console.log(`${done.copied} copied, ${done.skipped} already there, ${done.missing.length} missing here, of ${files.length} files.`);
  for (const key of done.missing) console.log(`  missing: ${key}`);
} finally {
  await prisma.$disconnect();
}
