import type { Response } from 'express';
import { z } from 'zod';

export const PAGE_SIZE = 100;

/** Query for a long list: `cursor` is the id of the last row already loaded. */
export const pageQuery = z.object({
  cursor: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(500).default(PAGE_SIZE),
});
export type PageQuery = z.output<typeof pageQuery>;

/** Prisma options for one page, one row over so we know if there are more. Order by something unique at the end (the id). */
export const page = (q: PageQuery) => ({ take: q.limit + 1, ...(q.cursor ? { cursor: { id: q.cursor }, skip: 1 } : {}) });

/** Drops the extra row and, when there was one, says where the next page starts in the X-Next-Cursor header. */
export function nextCursor<T extends { id: string }>(res: Response, rows: T[], q: PageQuery): T[] {
  if (rows.length <= q.limit) return rows;
  const kept = rows.slice(0, q.limit);
  res.setHeader('X-Next-Cursor', kept[kept.length - 1].id);
  return kept;
}
