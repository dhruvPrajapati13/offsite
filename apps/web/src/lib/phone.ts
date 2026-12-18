/** Country codes offered next to a phone number; India first. */
export const PHONE_CODES = ["+91", "+971", "+966", "+974", "+965", "+968", "+973", "+977", "+975", "+880", "+94", "+1", "+44", "+61", "+65"];

/** Splits a saved number into its country code and the rest. Numbers saved without a code are taken as Indian. */
export function splitPhone(phone: string | null | undefined): { code: string; number: string } {
  const p = (phone ?? "").trim();
  const spaced = /^(\+\d{1,3})[\s-]+(.+)$/.exec(p);
  if (spaced) return { code: spaced[1], number: spaced[2] };
  const code = [...PHONE_CODES].sort((a, b) => b.length - a.length).find((c) => p.startsWith(c));
  return code ? { code, number: p.slice(code.length).trim() } : { code: "+91", number: p };
}

/** "+91 98765 43210"; a number typed with its own code is kept as it is. */
export function joinPhone(code: string, number: string | null | undefined): string {
  const n = (number ?? "").trim();
  return !n || n.startsWith("+") ? n : `${code} ${n}`;
}
