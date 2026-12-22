/**
 * Forge production adapters for the product HTTP ports.
 * The only module (besides src/forge/*) that imports @forge/api.
 */
import api, { assumeTrustedRoute } from '@forge/api';
import type { GraphHttp, GraphResult, HttpResult, ProductHttp, RequestInit } from './http';

type Requester = ReturnType<typeof api.asUser>;

function toInit(init?: RequestInit) {
  const headers: Record<string, string> = { Accept: 'application/json', ...(init?.headers ?? {}) };
  let body: string | undefined;
  if (init?.body !== undefined) {
    body = typeof init.body === 'string' ? init.body : JSON.stringify(init.body);
    headers['Content-Type'] = headers['Content-Type'] ?? 'application/json';
  }
  return { method: init?.method ?? 'GET', headers, body };
}

function wrap(res: { status: number; ok: boolean; json: () => Promise<unknown>; text: () => Promise<string> }): HttpResult {
  return { status: res.status, ok: res.ok, json: <T>() => res.json() as Promise<T>, text: () => res.text() };
}

/** Paths are built internally with `seg()`-encoded segments, so they are safe to trust. */
export function forgeJira(requester: Requester): ProductHttp {
  return { request: async (path, init) => wrap(await requester.requestJira(assumeTrustedRoute(path), toInit(init))) };
}

export function forgeConfluence(requester: Requester): ProductHttp {
  return { request: async (path, init) => wrap(await requester.requestConfluence(assumeTrustedRoute(path), toInit(init))) };
}

export function forgeGraph(): GraphHttp {
  return {
    async query(query, variables, operationName): Promise<GraphResult> {
      // Teamwork Graph is only reachable as the current user (asApp is not supported).
      const res = await api.asUser().requestTeamworkGraph(query, variables, operationName);
      let parsed: { data?: Record<string, unknown> | null; errors?: GraphResult['errors'] } = {};
      try {
        parsed = (await res.json()) as typeof parsed;
      } catch {
        parsed = { errors: [{ message: `Non-JSON response (HTTP ${res.status})` }] };
      }
      return { status: res.status, data: parsed.data ?? null, errors: parsed.errors };
    },
  };
}

export const asUser = (): Requester => api.asUser();
export const asApp = (): Requester => api.asApp() as unknown as Requester;
