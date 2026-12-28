/**
 * Browser API client. Calls go to /api/* (proxied to the NestJS API by next.config.ts).
 * The access token lives only in memory; the refresh token is an httpOnly cookie.
 * On a 401 the client refreshes once and retries.
 */

import type { AuthResponse } from "@offsite/shared";

export interface FieldError {
  path: string;
  message: string;
}

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public fieldErrors: FieldError[] = [],
    /** STALE: someone else changed the record first. */
    public code?: string,
  ) {
    super(message);
  }
}

/** What signing in and every refresh answer with. */
export type Session = AuthResponse & { mustChangePassword?: boolean; hasPassword?: boolean };

let accessToken: string | null = null;
let refreshing: Promise<Session | null> | null = null;
let onSessionLost: (() => void) | null = null;

export function setAccessToken(token: string | null) {
  accessToken = token;
}
export function setSessionLostHandler(fn: () => void) {
  onSessionLost = fn;
}

/** Exchanges the refresh cookie for a new access token, or null when nobody is signed in. Concurrent callers share one request. */
export function refreshSession(): Promise<Session | null> {
  refreshing ??= fetch("/api/auth/refresh", { method: "POST", credentials: "same-origin" })
    .then(async (res) => {
      if (!res.ok) {
        accessToken = null;
        return null;
      }
      const session = (await res.json()) as Session;
      accessToken = session.accessToken;
      return session;
    })
    .catch(() => null)
    .finally(() => {
      refreshing = null;
    });
  return refreshing;
}

type Options = Omit<RequestInit, "body"> & {
  body?: unknown;
  retry?: boolean;
  /** The version of the record being edited. The save is refused if someone else has changed it since. */
  version?: number;
};

/**
 * One key for each create that hasn't been answered yet, so sending the same thing again (a double tap, or after the
 * connection drops) gives the first result instead of saving twice.
 */
const pendingKeys = new Map<string, string>();
const newKey = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");

async function request(path: string, opts: Options = {}): Promise<Response> {
  const headers = new Headers(opts.headers);
  if (accessToken) headers.set("Authorization", `Bearer ${accessToken}`);
  let body: BodyInit | undefined;
  if (opts.body instanceof FormData) body = opts.body;
  else if (opts.body !== undefined) {
    headers.set("Content-Type", "application/json");
    body = JSON.stringify(opts.body);
  }
  if (opts.version !== undefined) headers.set("If-Match", String(opts.version));
  const create = opts.method === "POST" && !(body instanceof FormData) && !path.startsWith("/auth/") ? `${path}\n${body ?? ""}` : null;
  if (create) {
    if (!pendingKeys.has(create)) pendingKeys.set(create, newKey());
    headers.set("Idempotency-Key", pendingKeys.get(create)!);
  }
  const send = () => fetch(`/api${path}`, { ...opts, headers, body, credentials: "same-origin" });
  let res: Response;
  try {
    res = await send().catch(async (err: unknown) => {
      // The save may or may not have arrived; with the same key it is safe to ask again.
      if (!create || opts.signal?.aborted) throw err;
      await new Promise((r) => setTimeout(r, 1000));
      return send();
    });
  } catch (err) {
    if (opts.signal?.aborted) throw err;
    throw new ApiError(0, "Can't reach the server. Check your connection and try again.");
  }
  // Answered: the next one is a new save. After a server error or an expired sign-in the key is kept for the next try.
  if (create && res.status < 500 && res.status !== 401) pendingKeys.delete(create);
  if (res.status === 401 && opts.retry !== false && !path.startsWith("/auth/")) {
    if (await refreshSession()) return request(path, { ...opts, retry: false });
    onSessionLost?.();
  }
  if (!res.ok) {
    let message = "Something went wrong. Please try again.";
    let fieldErrors: FieldError[] = [];
    let code: string | undefined;
    try {
      const data = await res.json();
      if (typeof data.message === "string") message = data.message;
      else if (Array.isArray(data.message)) message = data.message[0];
      if (Array.isArray(data.errors)) fieldErrors = data.errors;
      if (typeof data.code === "string") code = data.code;
    } catch {
      /* non-JSON error */
    }
    throw new ApiError(res.status, message, fieldErrors, code);
  }
  return res;
}

export async function api<T = unknown>(path: string, opts?: Options): Promise<T> {
  const res = await request(path, opts);
  if (res.status === 204) return undefined as T;
  return res.json() as Promise<T>;
}

/** One page of a long list, and where the next one starts. */
export async function apiPage<T>(path: string): Promise<{ data: T; next: string | null }> {
  const res = await request(path);
  return { data: (await res.json()) as T, next: res.headers.get("X-Next-Cursor") };
}

/** Downloads an authenticated file response (e.g. Excel export) through a temporary link. */
export async function downloadFile(path: string, fallbackName: string) {
  const res = await request(path);
  const blob = await res.blob();
  const disposition = res.headers.get("Content-Disposition") ?? "";
  const name = /filename="?([^";]+)"?/.exec(disposition)?.[1] ?? fallbackName;
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement("a"), { href: url, download: name });
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
