type VercelContext = { get?: () => { waitUntil?: (work: Promise<unknown>) => void } | undefined };

/**
 * Work that goes on after the response. Vercel may pause the server as soon as it has answered, so it is told to wait
 * for this (what waitUntil in @vercel/functions does). Anywhere else the server keeps running and nothing is needed.
 */
export function keepAlive(work: Promise<unknown>) {
  const context = (globalThis as unknown as Record<symbol, VercelContext | undefined>)[Symbol.for('@vercel/request-context')];
  context?.get?.()?.waitUntil?.(work);
}
