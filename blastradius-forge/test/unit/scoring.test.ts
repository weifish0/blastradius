import { describe, expect, it } from 'vitest';
import { assess, decisionFor, ENGINE_VERSION, PILLARS, THRESHOLDS } from '../../src/domain/scoring';
import { createWaiver, decideWaiver, GENESIS_HASH } from '../../src/domain/waiver';
import type { Actor, ChangeContext } from '../../src/domain/types';
import { ACID_ADR, context, DAY, freeze, graph, incident, NOW, page, RETRY_POSTMORTEM, snapshot } from '../fixtures';

const risky = (): ChangeContext => {
  const issue = snapshot({
    key: 'PAY-2',
    summary: 'Switch payment ledger to async eventual consistency',
    description: 'Postings move to Kafka; balances become eventually consistent. Failed postings are retried automatically until they succeed.',
    labels: ['payments-ledger', 'settlement'],
    fixVersions: [{ id: 'v1', name: '2.4', released: false, releaseDate: new Date(NOW + 4 * DAY).toISOString().slice(0, 10) }],
  });
  const adr = page('100', 'ADR-014: Strict ACID Ledger', ACID_ADR, ['adr', 'payments-ledger']);
  return context({
    issue,
    dependencyGraph: graph('PAY-2', [['PAY-3', 'PAY-2'], ['PAY-2', 'PAY-5'], ['PAY-5', 'PAY-6']], { 'PAY-3': { priority: 'High' } }),
    linkedPages: [adr],
    adrPages: [adr],
    postmortemPages: [page('900', 'Postmortem: Settlement Retry Storm', RETRY_POSTMORTEM, ['postmortem', 'settlement'])],
    incidents: [incident('PAY-4', { summary: 'Ledger primary CPU saturation', labels: ['incident', 'payments-ledger'] })],
    freezeWindows: [freeze({ startsAt: NOW + 2 * DAY, endsAt: NOW + 12 * DAY, services: ['payments-ledger'] })],
  });
};

describe('five-pillar scoring engine', () => {
  it('blocks a change that hits an incident, an ADR and an open blocker', () => {
    const a = assess(risky(), { now: NOW, trigger: 'manual' });
    expect(a.verdict).toBe('BLOCKED');
    expect(a.score).toBeLessThan(THRESHOLDS.blocked);
    expect(a.blockers.map((b) => b.id)).toEqual(expect.arrayContaining(['incident:PAY-4', 'adr:100:eventual-consistency', 'dep-blocker:PAY-3']));
    expect(a.pillars.map((p) => p.id)).toEqual(PILLARS.map((p) => p.id));
    expect(a.engineVersion).toBe(ENGINE_VERSION);
    expect(decisionFor(a.verdict)).toBe('BLOCKED');
  });

  it('is deterministic: same context → identical score, evidence order and fingerprint', () => {
    const a = assess(risky(), { now: NOW, trigger: 'manual' });
    const b = assess(risky(), { now: NOW, trigger: 'manual' });
    expect(b.fingerprint).toBe(a.fingerprint);
    expect(b.evidence.map((e) => e.id)).toEqual(a.evidence.map((e) => e.id));
    expect(JSON.stringify(b.graph)).toBe(JSON.stringify(a.graph));
  });

  it('is independent of the order sources returned data in', () => {
    const ctx = risky();
    const shuffled = { ...ctx, incidents: [...ctx.incidents, incident('OPS-9', { summary: 'CDN errors', labels: ['incident'], priority: 'High' })].reverse(), dependencyGraph: { ...ctx.dependencyGraph, edges: [...ctx.dependencyGraph.edges].reverse() } };
    const base = { ...ctx, incidents: [...ctx.incidents, incident('OPS-9', { summary: 'CDN errors', labels: ['incident'], priority: 'High' })] };
    expect(assess(shuffled, { now: NOW, trigger: 'manual' }).fingerprint).toBe(assess(base, { now: NOW, trigger: 'manual' }).fingerprint);
  });

  it('rates a clean, flagged, owned change as SAFE_TO_SHIP', () => {
    const a = assess(context({ issue: snapshot({ fixVersions: [{ id: 'v', name: '1', released: false }] }) }), { now: NOW, trigger: 'manual' });
    expect(a.verdict).toBe('SAFE_TO_SHIP');
    expect(a.score).toBeGreaterThanOrEqual(THRESHOLDS.caution);
    expect(a.blockers).toEqual([]);
  });

  it('keeps every score within 0–100 even under extreme evidence', () => {
    const ctx = risky();
    ctx.incidents = Array.from({ length: 20 }, (_, i) => incident(`OPS-${i}`, { labels: ['incident', 'payments-ledger'] }));
    const a = assess(ctx, { now: NOW, trigger: 'manual' });
    for (const p of a.pillars) expect(p.score).toBeGreaterThanOrEqual(0);
    expect(a.score).toBeGreaterThanOrEqual(0);
    expect(a.score).toBeLessThanOrEqual(100);
  });

  it('hard freeze in effect blocks; soft freeze only cautions; a release inside an upcoming freeze is high risk', () => {
    const hard = assess(context({ freezeWindows: [freeze()] }), { now: NOW, trigger: 'manual' });
    expect(hard.blockers.map((b) => b.id)).toEqual(['freeze:f1']);
    const soft = assess(context({ freezeWindows: [freeze({ enforcement: 'soft' })] }), { now: NOW, trigger: 'manual' });
    expect(soft.verdict).toBe('SHIP_WITH_CAUTION');
    const release = assess(context({ issue: snapshot({ fixVersions: [{ id: 'v', name: '1', released: false, releaseDate: new Date(NOW + 4 * DAY).toISOString().slice(0, 10) }] }), freezeWindows: [freeze({ startsAt: NOW + 2 * DAY })] }), { now: NOW, trigger: 'manual' });
    expect(release.evidence.find((e) => e.id.startsWith('freeze-release:'))?.severity).toBe('high');
    const otherProject = assess(context({ freezeWindows: [freeze({ projectKeys: ['OPS'] })] }), { now: NOW, trigger: 'manual' });
    expect(otherProject.evidence.some((e) => e.id.startsWith('freeze'))).toBe(false);
  });

  it('treats unrelated P1 incidents as low-severity capacity risk only', () => {
    const a = assess(context({ incidents: [incident('OPS-1', { summary: 'Search cluster down', labels: ['incident', 'search'] })] }), { now: NOW, trigger: 'manual' });
    expect(a.evidence.find((e) => e.id === 'incident:OPS-1')).toMatchObject({ severity: 'low', blocking: false });
  });

  it('applies a valid human-approved waiver (half deduction, non-blocking) and re-blocks when it expires', () => {
    const ctx = risky();
    const agent: Actor = { accountId: 'a', channel: 'agent', agentName: 'cursor' };
    const human: Actor = { accountId: 'vp', displayName: 'VP', channel: 'ui' };
    const req = createWaiver({ id: 'w1', issue: ctx.issue, evidenceIds: ['incident:PAY-4', 'adr:100:eventual-consistency', 'dep-blocker:PAY-3'], justification: 'Regulatory deadline, VP accepted risk with rollback.', expiresInHours: 2, actor: agent, now: NOW, prevChainHash: GENESIS_HASH });
    const pendingOnly = assess({ ...ctx, waivers: [req] }, { now: NOW, trigger: 'manual' });
    expect(pendingOnly.verdict).toBe('BLOCKED');
    expect(pendingOnly.evidence.some((e) => e.id.startsWith('gov-waiver-pending'))).toBe(true);

    const approved = decideWaiver(req, 'APPROVED', human, NOW, req.chainHash);
    const waived = assess({ ...ctx, waivers: [approved] }, { now: NOW, trigger: 'manual' });
    expect(waived.blockers).toEqual([]);
    expect(waived.evidence.find((e) => e.id === 'incident:PAY-4')).toMatchObject({ waived: true, waiverId: 'w1', deduction: 33 });
    expect(waived.score).toBeGreaterThan(pendingOnly.score);

    const later = assess({ ...ctx, waivers: [approved] }, { now: NOW + 3 * 3_600_000, trigger: 'manual' });
    expect(later.verdict).toBe('BLOCKED');
    expect(later.evidence.some((e) => e.id === 'waiver-invalid:w1')).toBe(true);
  });

  it('flags a tampered waiver as a critical governance blocker', () => {
    const ctx = context();
    const human: Actor = { accountId: 'vp', displayName: 'VP', channel: 'ui' };
    const w = createWaiver({ id: 'w9', issue: ctx.issue, evidenceIds: ['x'], justification: 'Legit justification text here.', expiresInHours: 5, actor: human, now: NOW, prevChainHash: GENESIS_HASH, approveImmediately: true });
    const a = assess({ ...ctx, waivers: [{ ...w, waivedEvidenceIds: ['everything'] }] }, { now: NOW, trigger: 'manual' });
    expect(a.evidence.find((e) => e.id === 'waiver-invalid:w9')).toMatchObject({ severity: 'critical', blocking: true });
  });

  it('rewards AI pre-flight checks and nudges AI-assisted work without one', () => {
    const issue = snapshot({ labels: ['ai-assisted'], fixVersions: [{ id: 'v', name: '1', released: false }] });
    const without = assess(context({ issue }), { now: NOW, trigger: 'manual' });
    expect(without.evidence.some((e) => e.id.startsWith('gov-preflight-missing'))).toBe(true);
    const withPf = assess(context({ issue, preflight: { checked: true, callCount: 2, agentName: 'cursor', verdict: 'BLOCKED', lastCheckedAt: NOW - 1000 } }), { now: NOW, trigger: 'manual' });
    expect(withPf.evidence.find((e) => e.id.startsWith('gov-preflight'))?.severity).toBe('info');
    expect(withPf.score).toBeGreaterThan(without.score);
  });

  it('builds a blast-radius graph whose edges only reference existing nodes and whose critical paths start at the change', () => {
    const a = assess(risky(), { now: NOW, trigger: 'manual' });
    const ids = new Set(a.graph.nodes.map((n) => n.id));
    expect(ids.size).toBe(a.graph.nodes.length);
    for (const e of a.graph.edges) {
      expect(ids.has(e.source)).toBe(true);
      expect(ids.has(e.target)).toBe(true);
    }
    expect(a.graph.criticalPaths.length).toBeGreaterThan(0);
    const root = a.graph.nodes.find((n) => n.kind === 'change')!;
    for (const p of a.graph.criticalPaths) expect(p[0]).toBe(root.id);
    expect(a.graph.nodes.find((n) => n.id === 'issue:PAY-6')?.hops).toBe(2);
    expect(a.graph.stats.downstreamIssues).toBe(2);
  });
});
