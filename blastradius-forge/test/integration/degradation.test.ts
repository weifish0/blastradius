/** Graceful degradation: every optional source can fail without breaking the assessment. */
import { describe, expect, it } from 'vitest';
import { createHarness } from '../../dev/harness';
import { assessIssue } from '../../src/services/assessmentService';
import { collectContext, SourceTimeoutError, withTimeout } from '../../src/services/contextCollector';

function scenario(opts: Parameters<typeof createHarness>[0] = {}) {
  const h = createHarness(opts);
  const blocker = h.site.addIssue({ summary: 'Upgrade driver', labels: ['payments-ledger'], priority: 'High', assignee: h.site.me });
  const target = h.site.addIssue({ summary: 'Move ledger postings to async Kafka with eventual consistency', labels: ['payments-ledger'], assignee: h.site.me, description: 'Balances become eventually consistent.' });
  const down1 = h.site.addIssue({ summary: 'Payout balance check', assignee: h.site.users[1] });
  const down2 = h.site.addIssue({ summary: 'Finance export' });
  h.site.addLink('Blocks', blocker.key, target.key);
  h.site.addLink('Blocks', target.key, down1.key);
  h.site.addLink('Blocks', down1.key, down2.key);
  h.site.addIssue({ summary: 'INCIDENT: payments-ledger latency', type: 'Incident', labels: ['incident', 'payments-ledger'], priority: 'Highest' });
  h.site.addPage({ title: 'ADR-014: ACID ledger', labels: ['adr', 'payments-ledger'], storage: '<p>Status: Accepted</p><h2>Decision</h2><ul><li>Ledger writes MUST NOT rely on eventual consistency.</li></ul>' });
  return { h, target: target.key, blocker: blocker.key, down1: down1.key, down2: down2.key };
}

const state = (a: { sources: { source: string; state: string }[] }, source: string) => a.sources.find((s) => s.source === source)?.state;

describe('context collector & degradation', () => {
  it('time-boxes a hanging source: Teamwork Graph never answers, the assessment still completes', async () => {
    const { h, target, blocker } = scenario();
    h.site.graphMode = 'hang';
    const t0 = Date.now();
    const ctx = await collectContext(h.deps, target, { sourceTimeoutMs: 50 });
    expect(Date.now() - t0).toBeLessThan(2_000);
    expect(ctx.teamworkGraph.state).toBe('unavailable');
    expect(ctx.teamworkGraph.detail).toMatch(/timed out/);
    expect(ctx.dependencyGraph.edges.some((e) => e.from === blocker)).toBe(true); // Jira sources unaffected
  });

  it('withTimeout rejects with SourceTimeoutError and passes through fast results', async () => {
    await expect(withTimeout(new Promise(() => undefined), 10)).rejects.toBeInstanceOf(SourceTimeoutError);
    await expect(withTimeout(Promise.resolve(42), 1_000)).resolves.toBe(42);
  });

  it('reads Jira link direction correctly and traverses multiple hops', async () => {
    const { h, target, blocker, down2 } = scenario();
    const ctx = await collectContext(h.deps, target);
    expect(ctx.dependencyGraph.edges).toEqual(expect.arrayContaining([expect.objectContaining({ from: blocker, to: target, relation: 'blocks' })]));
    expect(Object.keys(ctx.dependencyGraph.issues)).toContain(down2);
    const { assessment } = await assessIssue(h.deps, target, { trigger: 'manual' });
    expect(assessment.blockers.some((b) => b.id === `dep-blocker:${blocker}`)).toBe(true);
  });

  it('without JSM, incidents come from Jira issue types/labels and the source is marked degraded', async () => {
    const { h, target } = scenario({ jsm: false });
    const { assessment } = await assessIssue(h.deps, target, { trigger: 'manual' });
    expect(state(assessment, 'Incidents')).toBe('degraded');
    expect(assessment.blockers.some((b) => b.id.startsWith('incident:'))).toBe(true);
  });

  it('with JSM installed, incidents are attributed to JSM', async () => {
    const { h, target } = scenario({ jsm: true });
    const ctx = await collectContext(h.deps, target);
    expect(ctx.incidents[0]!.source).toBe('jsm');
    expect(ctx.sources.find((s) => s.source === 'Incidents')!.state).toBe('ok');
  });

  it('works when the site has no Incident issue type (label-only)', async () => {
    const { h, target } = scenario({ incidentType: false });
    const { assessment } = await assessIssue(h.deps, target, { trigger: 'manual' });
    expect(assessment.blockers.some((b) => b.id.startsWith('incident:'))).toBe(true);
  });

  it('Confluence outage → ADR/postmortem sources unavailable, Jira pillars still scored', async () => {
    const { h, target } = scenario();
    h.site.fault({ product: 'confluence', match: /./, status: 503 });
    const { assessment } = await assessIssue(h.deps, target, { trigger: 'manual' });
    expect(state(assessment, 'Living ADRs')).toBe('unavailable');
    expect(state(assessment, 'Postmortems')).toBe('unavailable');
    expect(assessment.verdict).toBe('BLOCKED');
    expect(assessment.pillars.find((p) => p.id === 'adr')!.score).toBe(100);
  });

  it('incident search failure (403) is reported, not thrown', async () => {
    const { h, target } = scenario();
    h.site.fault({ product: 'jira', match: /POST \/rest\/api\/3\/search\/jql/, status: 403, times: 1 });
    const { assessment } = await assessIssue(h.deps, target, { trigger: 'manual' });
    expect(assessment.sources.some((s) => s.state === 'unavailable')).toBe(true);
  });

  it.each([
    ['auth', 'unavailable'],
    ['not-enabled', 'unavailable'],
    ['rate-limit', 'unavailable'],
    ['throw', 'unavailable'],
  ] as const)('Teamwork Graph %s → %s with a transparent message', async (mode, expected) => {
    const { h, target } = scenario();
    h.site.graphMode = mode;
    const { assessment } = await assessIssue(h.deps, target, { trigger: 'manual' });
    expect(state(assessment, 'Teamwork Graph')).toBe(expected);
    expect(assessment.sources.find((s) => s.source === 'Teamwork Graph')!.detail).toMatch(/REST context only|failed/);
  });

  it('Teamwork Graph schema drift falls back to the minimal selection set', async () => {
    const { h, target } = scenario();
    h.site.graphMode = 'schema-drift';
    h.site.teams.set(h.site.me.accountId, [{ id: 'ari:cloud:identity::team/1', displayName: 'Payments Core' }]);
    const ctx = await collectContext(h.deps, target);
    expect(ctx.teamworkGraph.state).toBe('ok');
    expect(ctx.teamworkGraph.teams[0]!.id).toBe('ari:cloud:identity::team/1');
    expect(h.site.graphLog.filter((g) => g.operationName === 'blastradius_ownerTeams')).toHaveLength(2);
    expect(h.site.graphLog.every((g) => g.operationName.startsWith('blastradius_'))).toBe(true);
  });

  it('no user session (triggers run asApp) skips Teamwork Graph explicitly', async () => {
    const { h, target } = scenario({ graph: false });
    const { assessment } = await assessIssue(h.deps, target, { trigger: 'jira-event' });
    expect(state(assessment, 'Teamwork Graph')).toBe('skipped');
  });

  it('a missing issue fails clearly instead of producing a fake score', async () => {
    const { h } = scenario();
    await expect(assessIssue(h.deps, 'PAY-999', { trigger: 'manual' })).rejects.toThrow(/404/);
  });

  it('Teamwork Graph publish failures never fail the assessment', async () => {
    const { h, target } = scenario();
    h.deps.twg = { publish: async () => Promise.reject(new Error('connector offline')) };
    const r = await assessIssue(h.deps, target, { trigger: 'manual' });
    expect(r.assessment.verdict).toBe('BLOCKED');
    expect(r.twg?.state).toBe('error');
  });
});
