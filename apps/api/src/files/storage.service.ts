import { Injectable } from '@nestjs/common';
import { createReadStream } from 'node:fs';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import type { Readable } from 'node:stream';
import { config } from '../config.js';

/**
 * Where uploaded bytes live. Local disk for now; an S3 implementation can replace this
 * class without changing callers.
 */
@Injectable()
export class StorageService {
  private readonly root = resolve(config.uploadDir);

  private pathFor(key: string) {
    const p = resolve(join(this.root, key));
    if (!p.startsWith(this.root)) throw new Error('Invalid storage key');
    return p;
  }

  async put(key: string, data: Buffer) {
    const p = this.pathFor(key);
    await mkdir(dirname(p), { recursive: true });
    await writeFile(p, data);
  }

  read(key: string): Readable {
    return createReadStream(this.pathFor(key));
  }

  async remove(key: string) {
    await rm(this.pathFor(key), { force: true });
  }
}
