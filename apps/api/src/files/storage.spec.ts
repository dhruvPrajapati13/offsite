import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { InMemoryDisk } from '@nestjs/storage';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { config } from '../config.js';
import { copyUploads } from './copy-uploads.js';
import { createDisk, StorageService } from './storage.service.js';

const text = async (s: AsyncIterable<unknown>) => {
  let out = '';
  for await (const c of s) out += String(c);
  return out;
};

describe('storage', () => {
  it('starts on Vercel without a writable upload directory and refuses nonpersistent uploads', async () => {
    vi.stubEnv('VERCEL', '1');
    vi.stubEnv('VERCEL_ENV', 'production');
    const { uploadDir, storage } = config;
    const driver = storage.driver;
    try {
      storage.driver = 'local';
      config.uploadDir = import.meta.filename;
      const service = new StorageService();
      await expect(service.put('a.txt', Buffer.from('test'))).rejects.toMatchObject({ status: 503 });
    } finally {
      storage.driver = driver;
      config.uploadDir = uploadDir;
      vi.unstubAllEnvs();
    }
  });

  it('works against an S3-compatible bucket', async () => {
    // As much of S3 as uploads use: put, get, head and delete by path.
    const objects = new Map<string, { data: Buffer; type?: string }>();
    const server: Server = createServer((req, res) => {
      const key = decodeURIComponent(req.url!.split('?')[0]);
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        const found = objects.get(key);
        if (!req.headers.authorization?.startsWith('AWS4-HMAC-SHA256')) return res.writeHead(403).end();
        if (req.method === 'PUT') {
          objects.set(key, { data: Buffer.concat(chunks), type: req.headers['content-type'] });
          return res.writeHead(200, { etag: '"1"' }).end();
        }
        if (req.method === 'DELETE') return (objects.delete(key), res.writeHead(204).end());
        if (!found) return res.writeHead(404, { 'content-type': 'application/xml' }).end(req.method === 'HEAD' ? undefined : '<Error><Code>NoSuchKey</Code></Error>');
        res.writeHead(200, { 'content-length': found.data.length, 'content-type': found.type ?? 'application/octet-stream', 'last-modified': new Date().toUTCString(), etag: '"1"' });
        res.end(req.method === 'HEAD' ? undefined : found.data);
      });
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const before = structuredClone(config.storage);
    Object.assign(config.storage, { driver: 's3', s3: { bucket: 'offsite', region: 'auto', endpoint: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, forcePathStyle: true } });
    process.env.AWS_ACCESS_KEY_ID ??= 'test';
    process.env.AWS_SECRET_ACCESS_KEY ??= 'test';
    try {
      const storage = new StorageService();
      await storage.put('company/a.txt', Buffer.from('hello'), 'text/plain');
      expect(objects.get('/offsite/company/a.txt')?.data.toString()).toBe('hello');
      expect(await text(await storage.read('company/a.txt'))).toBe('hello');
      await storage.remove('company/a.txt');
      await expect(storage.read('company/a.txt')).rejects.toThrow('File not found');
    } finally {
      Object.assign(config.storage, before);
      server.close();
    }
  });

  it('refuses an unknown driver or a bucket without a name', () => {
    expect(() => createDisk('ftp')).toThrow('STORAGE_DRIVER');
    expect(() => createDisk('s3')).toThrow('S3_BUCKET');
  });

  describe('copying uploads', () => {
    const from = new InMemoryDisk();
    const to = new InMemoryDisk();
    beforeAll(() => from.put('a', Buffer.from('one')));

    it('copies once, skips what is there and reports what is missing', async () => {
      const files = [
        { storageKey: 'a', mimeType: 'text/plain', sizeBytes: 3 },
        { storageKey: 'gone', mimeType: null, sizeBytes: 1 },
      ];
      expect(await copyUploads(files, from, to)).toEqual({ copied: 1, skipped: 0, missing: ['gone'] });
      expect(await text((await to.get('a')).body)).toBe('one');
      expect(await copyUploads(files, from, to)).toEqual({ copied: 0, skipped: 1, missing: ['gone'] });
    });
  });
});
