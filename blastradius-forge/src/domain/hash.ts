import { createHash } from 'node:crypto';

/** Canonical JSON: object keys sorted recursively, undefined dropped — stable across runtimes. */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(sortDeep(value));
}

function sortDeep(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortDeep);
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      const v = (value as Record<string, unknown>)[key];
      if (v !== undefined) out[key] = sortDeep(v);
    }
    return out;
  }
  return value;
}

export function sha256(input: string): string {
  return createHash('sha256').update(input, 'utf8').digest('hex');
}

export function sha256Of(value: unknown): string {
  return sha256(canonicalJson(value));
}

/** Short, URL-safe deterministic id derived from content (used for demo-safe ids). */
export function shortId(prefix: string, ...parts: (string | number)[]): string {
  return `${prefix}_${sha256(parts.join('|')).slice(0, 12)}`;
}
