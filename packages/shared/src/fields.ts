/** Form field schemas shared by the money modules (not exported from the package). */
import { z } from 'zod';
import { amount, GST_RATES } from './site.js';

const blank = (v: unknown) => v === null || v === undefined || (typeof v === 'string' && v.trim() === '');
const num = (v: number | string) => (typeof v === 'number' ? v : Number(v.replace(/,/g, '')));

export const qty = amount(0.001, 1e9, 'a quantity');
export const nonNegative = (label: string) => amount(0, 1e12, label);

/** Empty counts as 0; may be negative (round-off). */
export const optionalMoney = z
  .union([z.number(), z.string(), z.null()])
  .optional()
  .transform((v, ctx) => {
    if (blank(v)) return 0;
    const n = num(v!);
    if (Number.isNaN(n) || Math.abs(n) > 1e12) {
      ctx.addIssue({ code: 'custom', message: 'Enter an amount' });
      return z.NEVER;
    }
    return n;
  });

/** Empty counts as 0. */
export const optionalAmount = optionalMoney.refine((n) => n >= 0, 'Enter an amount');

/** Empty stays empty (null); otherwise within the range. */
export const maybe = (min: number, max: number, message: string) =>
  z
    .union([z.number(), z.string(), z.null()])
    .optional()
    .transform((v, ctx) => {
      if (blank(v)) return null;
      const n = num(v!);
      if (Number.isNaN(n) || n < min || n > max) {
        ctx.addIssue({ code: 'custom', message });
        return z.NEVER;
      }
      return n;
    });

/** 0 to 100; empty counts as 0. */
export const percent = maybe(0, 100, 'Enter 0 to 100').transform((v) => v ?? 0);

export const gstRate = z.coerce
  .number()
  .refine((r) => (GST_RATES as readonly number[]).includes(r), 'Pick a GST rate')
  .default(0);

/** true: IGST; false: CGST + SGST; not given: decided from the two GST numbers. */
export const interState = z.boolean().nullish().transform((v) => v ?? null);
