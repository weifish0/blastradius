/**
 * Forge runtime composition root: builds production Deps (asUser/asApp HTTP, Forge SQL, Teamwork Graph).
 * Nothing outside src/forge and src/platform/forgeHttp.ts imports Forge SDKs.
 */
import { randomUUID } from 'node:crypto';
import { getAppContext } from '@forge/api';
import { migrationRunner, sql, type UpdateQueryResponse } from '@forge/sql';
import { graph } from '@forge/teamwork-graph';
import type { Assessment } from '../domain/types';
import { SqlStore, type SqlExecutor } from '../persistence/sqlStore';
import { asApp, asUser, forgeConfluence, forgeGraph, forgeJira } from '../platform/forgeHttp';
import { SETTINGS, type Deps, type TwgPublisher } from '../services/deps';
import { toTwgDocument } from '../services/twgDocument';

let enqueued = false;

export const forgeSql: SqlExecutor = {
  async query<T>(query: string, params: unknown[] = []): Promise<T[]> {
    const res = await sql.prepare<T>(query).bindParams(...params).execute();
    return (res.rows ?? []) as T[];
  },
  async execute(query: string, params: unknown[] = []) {
    const res = await sql.prepare<UpdateQueryResponse>(query).bindParams(...params).execute();
    return { affectedRows: Number((res.rows as UpdateQueryResponse | undefined)?.affectedRows ?? 0) };
  },
  async migrate(migrations) {
    if (!enqueued) {
      for (const m of migrations) migrationRunner.enqueue(m.name, m.ddl);
      enqueued = true;
    }
    return migrationRunner.run();
  },
};

export const store = new SqlStore(forgeSql);

export function log(message: string, data?: Record<string, unknown>): void {
  // Structured, PII-free logs (keys and ids only) — visible via `forge logs`.
  // eslint-disable-next-line no-console -- this is the structured logger
  console.log(JSON.stringify({ app: 'blastradius', message, ...(data ?? {}) }));
}

export const twgPublisher: TwgPublisher = {
  async publish(a: Assessment) {
    const conn = await store.getSetting<{ connectionId: string }>(SETTINGS.twgConnection);
    if (!conn?.connectionId) {
      return { state: 'not-configured', detail: 'Teamwork Graph connector not connected yet (Atlassian Administration → Connectors → BlastRadius Risk Insights).' };
    }
    const res = await graph.setObjects({ connectionId: conn.connectionId, objects: [toTwgDocument(a) as never] });
    if (!res.success) return { state: 'error', detail: res.error ?? 'setObjects failed' };
    const rejected = res.results?.rejected ?? [];
    if (rejected.length) return { state: 'rejected', detail: rejected.flatMap((r) => r.errors.map((e) => e.message)).join('; ').slice(0, 300) };
    return { state: 'published', detail: `Assessment for ${a.issueKey} written to Teamwork Graph as atlassian:document.` };
  },
};

export function appId(): string | undefined {
  try {
    const ari = String(getAppContext().appAri);
    return ari.match(/app\/([0-9a-f-]{36})/i)?.[1] ?? ari.split('/').pop();
  } catch {
    return undefined;
  }
}

export function environmentType(): string | undefined {
  try {
    return getAppContext().environmentType;
  } catch {
    return undefined;
  }
}

export function cloudIdFrom(installContext: unknown): string | undefined {
  const s = typeof installContext === 'string' ? installContext : '';
  return s.match(/site\/([0-9a-f-]{36})/i)?.[1];
}

export function buildDeps(mode: 'user' | 'app', ctx: { cloudId?: string; siteUrl?: string } = {}): Deps {
  const requester = mode === 'user' ? asUser() : asApp();
  return {
    jira: forgeJira(requester),
    confluence: forgeConfluence(requester),
    graph: mode === 'user' ? forgeGraph() : undefined,
    store,
    now: () => Date.now(),
    newId: (prefix) => `${prefix}_${randomUUID().replace(/-/g, '').slice(0, 20)}`,
    cloudId: ctx.cloudId,
    siteUrl: ctx.siteUrl?.replace(/\/$/, ''),
    twg: twgPublisher,
    log,
  };
}
