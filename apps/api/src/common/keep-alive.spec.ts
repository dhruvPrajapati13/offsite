import { afterEach, expect, it, vi } from 'vitest';
import { keepAlive } from './keep-alive.js';

const KEY = Symbol.for('@vercel/request-context');
const globals = globalThis as unknown as Record<symbol, unknown>;
afterEach(() => delete globals[KEY]);

it('asks Vercel to wait for work that outlives the response', () => {
  const waitUntil = vi.fn();
  globals[KEY] = { get: () => ({ waitUntil }) };
  const work = Promise.resolve();
  keepAlive(work);
  expect(waitUntil).toHaveBeenCalledWith(work);
});

it('does nothing on other servers', () => {
  expect(() => keepAlive(Promise.resolve())).not.toThrow();
});
