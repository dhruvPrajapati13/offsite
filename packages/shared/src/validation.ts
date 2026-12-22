import { isValidPhoneNumber } from 'libphonenumber-js/min';
import { z } from 'zod';

// Check grouping before removing separators. Accept 1,23,456 and 123,456.
const decimal = /^-?(?:(?:\d+|\d{1,3}(?:,\d{3})+|\d{1,2}(?:,\d{2})+,\d{3})(?:\.\d+)?|\.\d+)$/;

export function parseDecimal(value: string | number | null | undefined, money = false): number {
  const text = String(value ?? '').trim();
  if (!decimal.test(text) || (money && /\.\d{3,}$/.test(text))) return NaN;
  const n = Number(text.replace(/,/g, ''));
  return Number.isFinite(n) ? n : NaN;
}

export const parseMoney = (value: string | number | null | undefined) => parseDecimal(value, true);

const phone = z.string().trim().max(30).refine((value) => {
  if (!value) return true;
  if (!/^\+?\d+(?:[ -]\d+)*$/.test(value)) return false;
  const compact = value.replace(/[ -]/g, '');
  if (!compact.startsWith('+') || compact.startsWith('+91')) {
    return /^(?:\+91)?[6-9]\d{9}$/.test(compact);
  }
  return isValidPhoneNumber(compact);
}, 'Enter a 10-digit Indian mobile number or an international number with country code');

// PATCH must distinguish an omitted field from an explicit clear.
export const optionalPhone = phone.nullish().transform((value) => value === '' ? null : value);
export const phoneField = optionalPhone.transform((value) => value ?? null);

const optionalCode = (pattern: RegExp, message: string) =>
  z.string().trim().toUpperCase().refine((v) => !v || pattern.test(v), message)
    .nullish().transform((v) => v || null);

export const panField = optionalCode(/^[A-Z]{5}\d{4}[A-Z]$/, 'PAN looks like ABCDE1234F');
export const gstinField = optionalCode(
  /^(?:0[1-9]|[12]\d|3[0-8]|97|99)[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/,
  'GSTIN looks like 23ABCDE1234F1Z5',
);
export const bankAccountField = optionalCode(/^(?!0+$)\d{9,18}$/, 'Enter an account number with 9 to 18 digits');
