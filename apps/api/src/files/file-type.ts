/** What may open in the browser. None of these can run script on our address; everything else is only ever downloaded. */
export const INLINE_TYPES: ReadonlySet<string> = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/heic', 'image/avif', 'application/pdf']);

/** Extensions that promise one of those types. */
export const INLINE_EXT: ReadonlySet<string> = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.heic', '.heif', '.avif', '.pdf']);

export const DOWNLOAD_TYPE = 'application/octet-stream';

const HEIF_BRANDS = new Set(['heic', 'heix', 'heim', 'heis', 'hevc', 'hevx', 'mif1', 'msf1']);
const AVIF_BRANDS = new Set(['avif', 'avis']);

/** The type a file's own first bytes show, if it is one that may open in the browser. The name and the browser's word don't count. */
export function detectInlineType(data: Buffer): string | null {
  const text = (from: number, to: number) => data.toString('latin1', from, to);
  if (text(0, 8) === '\x89PNG\r\n\x1a\n') return 'image/png';
  if (text(0, 3) === '\xff\xd8\xff') return 'image/jpeg';
  if (/^GIF8[79]a$/.test(text(0, 6))) return 'image/gif';
  if (text(0, 4) === 'RIFF' && text(8, 12) === 'WEBP') return 'image/webp';
  if (text(4, 8) === 'ftyp') {
    // The main brand, then the compatible ones: an AVIF may name the general "mif1" first.
    const end = Math.min(data.readUInt32BE(0), data.length, 256);
    const brands = [text(8, 12)];
    for (let i = 16; i + 4 <= end; i += 4) brands.push(text(i, i + 4));
    if (brands.some((b) => AVIF_BRANDS.has(b))) return 'image/avif';
    if (brands.some((b) => HEIF_BRANDS.has(b))) return 'image/heic';
  }
  // Readers accept a few stray bytes before the header.
  if (text(0, 1024).includes('%PDF-')) return 'application/pdf';
  return null;
}

/** The type to keep for a file that isn't one of those: the browser's word, unless it names something we know it isn't or that can run. */
export function otherType(claimed: string | undefined): string {
  const type = (claimed ?? '').split(';')[0].trim().toLowerCase();
  if (!/^[\w.+-]+\/[\w.+-]+$/.test(type)) return DOWNLOAD_TYPE;
  if (type.startsWith('image/') || type === 'application/pdf') return DOWNLOAD_TYPE;
  if (/html|script|[/+]xml$/.test(type)) return DOWNLOAD_TYPE;
  return type;
}
