import { describe, expect, it } from 'vitest';
import { detectInlineType, otherType } from './file-type.js';

const bytes = (s: string) => Buffer.from(s, 'latin1');
const ftyp = (main: string, ...others: string[]) => {
  const body = bytes(`ftyp${main}\0\0\0\0${others.join('')}`);
  const size = Buffer.alloc(4);
  size.writeUInt32BE(body.length + 4);
  return Buffer.concat([size, body]);
};

describe('detectInlineType', () => {
  it.each([
    ['image/png', bytes('\x89PNG\r\n\x1a\n....')],
    ['image/jpeg', bytes('\xff\xd8\xff\xe0')],
    ['image/gif', bytes('GIF89a....')],
    ['image/webp', bytes('RIFF\x10\0\0\0WEBPVP8 ')],
    ['image/heic', ftyp('heic', 'mif1')],
    ['image/avif', ftyp('avif', 'mif1')],
    ['image/avif', ftyp('mif1', 'avif')],
    ['application/pdf', bytes('%PDF-1.4 test')],
    ['application/pdf', bytes('\n\n%PDF-1.7')],
  ])('knows %s by its content', (type, data) => {
    expect(detectInlineType(data)).toBe(type);
  });

  it.each([
    ['nothing', ''],
    ['a cut-off file', '\x89PN'],
    ['a cut-off ftyp box', '\0\0\0\x20ftyp'],
    ['a web page', '<!doctype html><script>alert(1)</script>'],
    ['an SVG', '<svg xmlns="http://www.w3.org/2000/svg"/>'],
    ['a video', '\0\0\0\x14ftypisom\0\0\0\0mp42'],
    ['a PDF header far into the file', `${' '.repeat(2000)}%PDF-1.4`],
  ])('refuses %s', (_, data) => {
    expect(detectInlineType(bytes(data))).toBeNull();
  });
});

describe('otherType', () => {
  it.each(['text/html', 'text/html; charset=utf-8', 'application/xhtml+xml', 'text/xml', 'image/svg+xml', 'text/javascript', 'image/png', 'application/pdf', 'nonsense', '', undefined])('drops %s', (t) => {
    expect(otherType(t)).toBe('application/octet-stream');
  });
  it.each(['text/plain', 'application/zip', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'])('keeps %s', (t) => {
    expect(otherType(t)).toBe(t);
  });
});
