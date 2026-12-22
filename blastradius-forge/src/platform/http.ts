/**
 * Product HTTP ports. Production wires these to `@forge/api` (asUser / asApp); tests, the local
 * preview and the MCP simulator wire them to an in-memory fake Atlassian site.
 */

export interface HttpResult {
  status: number;
  ok: boolean;
  json<T = unknown>(): Promise<T>;
  text(): Promise<string>;
}

export interface RequestInit {
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
  body?: unknown;
  headers?: Record<string, string>;
}

export interface ProductHttp {
  request(path: string, init?: RequestInit): Promise<HttpResult>;
}

export interface GraphResult {
  data?: Record<string, unknown> | null;
  errors?: { message: string; extensions?: Record<string, unknown> }[];
  status: number;
}

export interface GraphHttp {
  query(query: string, variables: Record<string, unknown>, operationName: string): Promise<GraphResult>;
}

export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly path: string,
    readonly body: string,
  ) {
    super(`HTTP ${status} on ${path.split('?')[0]}: ${body.slice(0, 240)}`);
    this.name = 'HttpError';
  }
}

/** Encode a path segment. Every dynamic path segment MUST go through this. */
export const seg = (v: string | number): string => encodeURIComponent(String(v));

export function qs(params: Record<string, string | number | boolean | undefined>): string {
  const parts = Object.entries(params)
    .filter(([, v]) => v !== undefined)
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`);
  return parts.length ? `?${parts.join('&')}` : '';
}

export async function requestJson<T>(http: ProductHttp, path: string, init?: RequestInit): Promise<T> {
  const res = await http.request(path, init);
  if (!res.ok) throw new HttpError(res.status, path, await safeText(res));
  if (res.status === 204) return undefined as T;
  const body = await res.text();
  return (body ? JSON.parse(body) : undefined) as T;
}

async function safeText(res: HttpResult): Promise<string> {
  try {
    return await res.text();
  } catch {
    return '';
  }
}

export function describeError(err: unknown): string {
  if (err instanceof HttpError) {
    if (err.status === 401 || err.status === 403) return `permission denied (${err.status})`;
    if (err.status === 404) return 'not found or product not installed (404)';
    if (err.status === 429) return 'rate limited (429) — try again shortly';
    return `HTTP ${err.status}`;
  }
  if (err instanceof Error) return err.message.slice(0, 200);
  return String(err).slice(0, 200);
}

export async function timed<T>(fn: () => Promise<T>): Promise<{ value: T; ms: number }> {
  const t0 = Date.now();
  const value = await fn();
  return { value, ms: Date.now() - t0 };
}
