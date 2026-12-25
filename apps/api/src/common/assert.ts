/** Prisma Decimal (or null) to number. */
export const num = (d: { toString(): string } | null | undefined) => (d === null || d === undefined ? null : Number(d));
export const isoDate = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);
