import {
  ApiErrorSchema,
  LowStockReportResponseSchema,
  type LowStockReportResponse,
  SyncPullResponseSchema,
  SyncPushResponseSchema,
  type SyncPullResponse,
  type SyncPushRequest,
  type SyncPushResponse,
} from '@stocksync/shared';
import type { z } from 'zod';

/**
 * - network  — no response (offline, DNS, timeout)        → retry with backoff
 * - server   — 5xx / 408 / 429                            → retry with backoff
 * - contract — response did not match the shared schema   → retry with backoff (deploy skew)
 * - auth     — 401 even after a token refresh             → wait for the user to sign in again
 * - rejected — other 4xx (400, 403, 404, 413…)            → FAILED, no automatic retry
 */
export type SyncApiErrorKind = 'network' | 'server' | 'contract' | 'auth' | 'rejected';

export class SyncApiError extends Error {
  constructor(
    readonly kind: SyncApiErrorKind,
    message: string,
    readonly status: number | null = null,
  ) {
    super(message);
    this.name = 'SyncApiError';
  }

  get retryable(): boolean {
    return this.kind === 'network' || this.kind === 'server' || this.kind === 'contract';
  }
}

/** Port the SyncEngine depends on (tests use a fake). */
export interface SyncApi {
  push(request: SyncPushRequest): Promise<SyncPushResponse>;
  pull(since: number, limit: number): Promise<SyncPullResponse>;
  /** Targeted reconcile pull: the server copy of exactly these items; cursor untouched. */
  pullItems(ids: readonly string[]): Promise<SyncPullResponse>;
}

/** Read-only server reports (`GET /reports/*`). Not used by the SyncEngine. */
export interface ReportsApi {
  lowStockReport(): Promise<LowStockReportResponse>;
}

export interface HttpSyncApiOptions {
  /** e.g. http://192.168.1.20:4000/api/v1 */
  baseUrl: string;
  /** Firebase ID token; `forceRefresh` after a 401. null = not signed in. */
  getToken: (forceRefresh: boolean) => Promise<string | null>;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

export function createHttpSyncApi({
  baseUrl,
  getToken,
  fetchImpl = fetch,
  timeoutMs = 20_000,
}: HttpSyncApiOptions): SyncApi & ReportsApi {
  const root = baseUrl.replace(/\/+$/, '');

  async function send(method: 'GET' | 'POST', path: string, body: unknown, forceRefresh: boolean): Promise<Response> {
    const token = await getToken(forceRefresh);
    if (!token) throw new SyncApiError('auth', 'Sign in to sync with the server.');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      return await fetchImpl(`${root}${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/json',
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: controller.signal,
      });
    } catch (error) {
      const aborted = error instanceof Error && error.name === 'AbortError';
      throw new SyncApiError('network', aborted ? `No response within ${timeoutMs / 1000} s` : 'Server unreachable');
    } finally {
      clearTimeout(timer);
    }
  }

  async function request<T>(method: 'GET' | 'POST', path: string, body: unknown, schema: z.ZodType<T>): Promise<T> {
    let res = await send(method, path, body, false);
    if (res.status === 401) res = await send(method, path, body, true); // expired token: refresh once

    let json: unknown;
    try {
      json = await res.json();
    } catch {
      json = null;
    }

    if (!res.ok) {
      const parsed = ApiErrorSchema.safeParse(json);
      const message = parsed.success ? parsed.data.message : `HTTP ${res.status}`;
      if (res.status === 401) throw new SyncApiError('auth', 'Your session expired. Sign in again to sync.', 401);
      if (res.status >= 500 || res.status === 408 || res.status === 429) {
        throw new SyncApiError('server', `Server error (${res.status}): ${message}`, res.status);
      }
      throw new SyncApiError('rejected', `Rejected (${res.status}): ${message}`, res.status);
    }

    const parsed = schema.safeParse(json);
    if (!parsed.success) throw new SyncApiError('contract', 'Unexpected response from the server', res.status);
    return parsed.data;
  }

  return {
    push: (body) => request('POST', '/sync/push', body, SyncPushResponseSchema),
    pull: (since, limit) =>
      request('GET', `/sync/pull?since=${encodeURIComponent(String(since))}&limit=${limit}`, undefined, SyncPullResponseSchema),
    pullItems: (ids) =>
      request('GET', `/sync/pull?item_ids=${ids.map(encodeURIComponent).join(',')}`, undefined, SyncPullResponseSchema),
    lowStockReport: () => request('GET', '/reports/low-stock', undefined, LowStockReportResponseSchema),
  };
}
