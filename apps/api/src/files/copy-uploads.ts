import type { StorageDisk } from '@nestjs/storage';

export interface StoredFile {
  storageKey: string;
  mimeType: string | null;
  sizeBytes: number;
}

/** Copies files from one disk to another, skipping those already there with the same size. Safe to run again. */
export async function copyUploads(files: StoredFile[], from: StorageDisk, to: StorageDisk) {
  const done = { copied: 0, skipped: 0, missing: [] as string[] };
  const queue = [...files];
  const worker = async () => {
    for (let f = queue.shift(); f; f = queue.shift()) {
      if (!(await from.exists(f.storageKey))) {
        done.missing.push(f.storageKey);
      } else if ((await to.exists(f.storageKey)) && (await to.stat(f.storageKey)).size === f.sizeBytes) {
        done.skipped++;
      } else {
        const data = await from.getBuffer(f.storageKey);
        await to.put(f.storageKey, data, { contentLength: data.length, ...(f.mimeType ? { contentType: f.mimeType } : {}) });
        done.copied++;
      }
    }
  };
  await Promise.all(Array.from({ length: 4 }, worker));
  return done;
}
