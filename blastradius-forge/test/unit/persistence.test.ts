/**
 * Persistence contract tests.
 *  1. Static SQL contract for SqlStore: every statement is single, fully parameterised, and only touches
 *     tables/columns declared by the migrations (Forge SQL has no local engine, so we verify the contract).
 *  2. Behavioural contract shared by MemoryStore (the preview/test implementation).
 */
import { describe, expect, it } from 'vitest';
import { MIGRATIONS } from '../../src/persistence/migrations';
import { MemoryStore } from '../../src/persistence/memoryStore';
import { SqlStore, type SqlExecutor } from '../../src/persistence/sqlStore';
import { assess } from '../../src/domain/scoring';
import { createWaiver, GENESIS_HASH } from '../../src/domain/waiver';
import type { McpAuditEntry } from '../../src/domain/types';
import { context, freeze, NOW } from '../fixtures';

const schema = new Map<string, Set<string>>();
for (const m of MIGRATIONS) {
  const table = m.ddl.match(/CREATE TABLE IF NOT EXISTS (\w+)/)?.[1];
  if (!table) continue;
  const cols = [...m.ddl.matchAll(/^\s*(\w+)\s+(VARCHAR|CHAR|BIGINT|INT|TINYINT|TEXT|LONGTEXT|DOUBLE|BOOLEAN)/gim)].map((x) => x[1]!.toLowerCase());
  schema.set(table, new Set(cols));
}

interface Call {
  sql: string;
  params: unknown[];
}

function recorder(rows: (sql: string) => Record<string, unknown>[] = () => []) {
  const calls: Call[] = [];
  const migrated: string[] = [];
  const db: SqlExecutor = {
    async query<T>(sql: string, params: unknown[] = []) {
      calls.push({ sql, params });
      return rows(sql) as T[];
    },
    async execute(sql: string, params: unknown[] = []) {
      calls.push({ sql, params });
      return { affectedRows: 1 };
    },
    async migrate(m) {
      migrated.push(...m.map((x) => x.name));
      return migrated;
    },
  };
  return { db, calls, migrated };
}

function checkStatement({ sql, params }: Call) {
  const placeholders = (sql.match(/\?/g) ?? []).length;
  expect(placeholders, sql).toBe(params.length);
  expect(sql.trim().replace(/;\s*$/, ''), 'single statement').not.toContain(';');
  expect(sql, 'no inline string literals (values must be bound)').not.toMatch(/=\s*'[^']*'/);
  expect(sql, 'Forge SQL / TiDB rejects bound LIMIT ? parameters').not.toMatch(/\bLIMIT\s+\?/i);
  for (const p of params) expect(['string', 'number', 'boolean'].includes(typeof p) || p === null, `param type ${typeof p} in ${sql}`).toBe(true);
  const tables = [...sql.replace(/ON DUPLICATE KEY UPDATE/gi, '').matchAll(/\b(?:FROM|INTO|UPDATE|JOIN)\s+(\w+)/gi)].map((m) => m[1]!);
  for (const t of tables) expect(schema.has(t), `unknown table ${t}`).toBe(true);
  const insert = sql.match(/INSERT INTO (\w+)\s*\(([^)]+)\)/i);
  if (insert) for (const col of insert[2]!.split(',').map((c) => c.trim().toLowerCase())) expect(schema.get(insert[1]!)!.has(col), `${insert[1]}.${col}`).toBe(true);
}

describe('Forge SQL migrations', () => {
  it('are idempotent, uniquely versioned, single-statement and free of foreign keys', () => {
    const names = MIGRATIONS.map((m) => m.name);
    expect(new Set(names).size).toBe(names.length);
    expect([...names].sort()).toEqual(names);
    for (const m of MIGRATIONS) {
      expect(m.ddl).toMatch(/^(CREATE TABLE IF NOT EXISTS|CREATE INDEX|ALTER TABLE)/);
      expect(m.ddl).not.toMatch(/FOREIGN KEY|REFERENCES/i);
      expect(m.ddl.trim()).not.toMatch(/;[\s\S]+/);
    }
    expect(schema.size).toBeGreaterThanOrEqual(12);
  });
});

describe('SqlStore SQL contract', () => {
  it('runs migrations once and every statement is parameterised against the declared schema', async () => {
    const a = assess(context(), { now: NOW, trigger: 'manual' });
    const w = createWaiver({ id: 'w1', issue: context().issue, evidenceIds: ['x'], justification: 'twenty characters at least', expiresInHours: 4, actor: { accountId: 'u', channel: 'agent', agentName: 'cursor' }, now: NOW, prevChainHash: GENESIS_HASH });
    const audit: McpAuditEntry = { id: 'a1', tool: 'check_ship_confidence', agentName: 'cursor', accountId: 'u', issueKey: 'PAY-1', decision: 'BLOCKED', score: 40, latencyMs: 10, summary: 's', createdAt: NOW, isDemo: false };
    const { db, calls, migrated } = recorder();
    const s = new SqlStore(db);
    await s.saveAssessment(a, true);
    await s.latestAssessment('PAY-1');
    await s.history('PAY-1', 10);
    await s.projectRows('PAY', 50);
    await s.issuesCitingPage('123');
    await s.markStale(['PAY-1', 'PAY-2']);
    await s.markStale([]);
    await s.isStale('PAY-1');
    await s.listFreezeWindows();
    await s.saveFreezeWindow(freeze());
    await s.deleteFreezeWindow('f1');
    await s.listAdrRules();
    await s.saveAdrRule({ id: 'r', name: 'n', description: 'd', protects: ['a'], conflictsWith: ['b'], severity: 'high', enabled: true, source: 'custom', createdAt: NOW, isDemo: false });
    await s.deleteAdrRule('r');
    await s.upsertRegistry({ pageId: '1', title: 't', url: 'u', status: 'accepted', kind: 'adr', constraintCount: 0, constraints: [], indexedAt: NOW, isDemo: false });
    await s.listRegistry();
    await s.deleteRegistry('1');
    await s.saveWaiver(w);
    await s.getWaiver('w1');
    await s.listWaivers({ issueKey: 'PAY-1', status: 'PENDING', limit: 10 });
    await s.appendLedger({ id: 'l1', waiverId: 'w1', status: 'PENDING', actor: 'agent:cursor', prevChainHash: w.prevChainHash, integrityHash: w.integrityHash, chainHash: w.chainHash, createdAt: NOW });
    await s.ledger();
    await s.appendAudit(audit);
    await s.listAudit({ limit: 20, issueKey: 'PAY-1' });
    await s.preflightFor('PAY-1');
    await s.getSetting('k');
    await s.setSetting('k', { v: 1 });
    await s.recordDemoArtifact({ id: 'issue:PAY-1', product: 'jira', ref: 'PAY-1', label: 'x', createdAt: NOW });
    await s.listDemoArtifacts();
    await s.deleteDemoArtifact('issue:PAY-1');
    await s.purgeDemoRows();
    await s.getBrief('PAY-1');
    await s.saveBrief({ issueKey: 'PAY-1', pageId: '9', url: 'u', version: 2, updatedAt: NOW });
    expect(migrated).toEqual(MIGRATIONS.map((m) => m.name));
    expect(calls.length).toBeGreaterThan(30);
    for (const c of calls) checkStatement(c);
  });

  it('maps rows back to domain objects (BIGINT strings, TINYINT flags, JSON columns)', async () => {
    const fw = freeze({ services: ['payments-ledger'] });
    const { db } = recorder((sql) => {
      if (/FROM freeze_windows/.test(sql)) return [{ id: fw.id, name: fw.name, starts_at: String(fw.startsAt), ends_at: String(fw.endsAt), enforcement: 'hard', reason: fw.reason, project_keys: JSON.stringify(fw.projectKeys), services: JSON.stringify(fw.services), created_by: 'u0', created_at: String(fw.createdAt), is_demo: 0 }];
      if (/FROM issue_latest/.test(sql) && /stale/.test(sql)) return [{ stale: 1 }];
      return [];
    });
    const s = new SqlStore(db);
    expect(await s.listFreezeWindows()).toEqual([fw]);
    expect(await s.isStale('PAY-1')).toBe(true);
  });

  it('retries migrations after a failure instead of caching the rejection', async () => {
    let attempts = 0;
    const db: SqlExecutor = { query: async () => [], execute: async () => ({ affectedRows: 0 }), migrate: async () => (++attempts === 1 ? Promise.reject(new Error('boom')) : []) };
    const s = new SqlStore(db);
    await expect(s.init()).rejects.toThrow('boom');
    await expect(s.init()).resolves.toBeUndefined();
    expect(attempts).toBe(2);
  });
});

describe('MemoryStore behaviour', () => {
  it('tracks latest assessment, history, staleness and page citations', async () => {
    const s = new MemoryStore();
    const a = assess(context(), { now: NOW, trigger: 'manual' });
    await s.saveAssessment(a, false);
    await s.saveAssessment({ ...a, score: 50, assessedAt: NOW + 1 }, false);
    expect((await s.latestAssessment('PAY-1'))!.score).toBe(50);
    expect((await s.history('PAY-1')).map((h) => h.score)).toEqual([a.score, 50]); // chronological, like SqlStore
    expect(await s.isStale('PAY-1')).toBe(false);
    await s.markStale(['PAY-1']);
    expect(await s.isStale('PAY-1')).toBe(true);
    expect(await s.isStale('NOPE-1')).toBe(false);
  });

  it('purges only demo rows', async () => {
    const s = new MemoryStore();
    const a = assess(context(), { now: NOW, trigger: 'manual' });
    await s.saveAssessment(a, true);
    await s.saveAssessment({ ...a, issueKey: 'PAY-9' }, false);
    await s.saveFreezeWindow(freeze({ id: 'demo', isDemo: true }));
    await s.saveFreezeWindow(freeze({ id: 'real' }));
    const purged = await s.purgeDemoRows();
    expect(purged.assessments).toBe(1);
    expect(purged.freezes).toBe(1);
    expect(await s.latestAssessment('PAY-9')).toBeDefined();
    expect((await s.listFreezeWindows()).map((f) => f.id)).toEqual(['real']);
  });

  it('summarises MCP pre-flight calls per issue', async () => {
    const s = new MemoryStore();
    await s.appendAudit({ id: '1', tool: 'check_ship_confidence', agentName: 'cursor', accountId: 'u', issueKey: 'PAY-1', decision: 'BLOCKED', score: 30, latencyMs: 5, summary: '', createdAt: NOW - 10, isDemo: false });
    await s.appendAudit({ id: '2', tool: 'check_ship_confidence', agentName: 'claude-code', accountId: 'u', issueKey: 'PAY-1', decision: 'WARNED', score: 70, latencyMs: 5, summary: '', createdAt: NOW, isDemo: false });
    expect(await s.preflightFor('PAY-1')).toMatchObject({ checked: true, callCount: 2, agentName: 'claude-code', verdict: 'WARNED' });
    expect(await s.preflightFor('PAY-2')).toMatchObject({ checked: false, callCount: 0 });
  });
});
