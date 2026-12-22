/** End-to-end: Judge Demo seeder → assessments → cleanup, against the in-memory Atlassian site. */
import { describe, expect, it } from 'vitest';
import { createHarness, seedDemo } from '../../dev/harness';
import { cleanupDemo, getDemoState, runDemoStep } from '../../src/services/demoSeeder';
import { DEMO_ISSUES, DEMO_LABEL, DEMO_PAGES } from '../../src/services/demoContent';

describe('Judge Demo seeder', () => {
  it('builds the full cross-product scenario with the intended verdicts', async () => {
    const h = createHarness();
    const s = await seedDemo(h);
    expect(s.status).toBe('ready');
    expect(s.warnings).toEqual([]);
    expect(Object.keys(s.issues).sort()).toEqual(DEMO_ISSUES.map((i) => i.slug).sort());
    expect(Object.keys(s.pages).sort()).toEqual(DEMO_PAGES.map((p) => p.slug).sort());

    const target = (await h.store.latestAssessment(s.issues.target!.key))!;
    expect(target.verdict).toBe('BLOCKED');
    expect(target.blockers.map((b) => b.id.split(':')[0])).toEqual(expect.arrayContaining(['incident', 'adr', 'dep-blocker']));
    expect(target.blockers.find((b) => b.id.startsWith('adr:'))!.snippet).toMatch(/MUST NOT be deferred to asynchronous queues/);
    expect(target.evidence.some((e) => e.id.startsWith('pm:'))).toBe(true);
    expect(target.evidence.some((e) => e.id.startsWith('freeze-release:'))).toBe(true);
    expect(target.graph.stats.downstreamIssues).toBeGreaterThanOrEqual(4);
    expect(target.graph.nodes.some((n) => n.kind === 'goal')).toBe(true); // Teamwork Graph goal
    expect(target.graph.nodes.some((n) => n.kind === 'team')).toBe(true);
    expect(target.sources.find((x) => x.source === 'Teamwork Graph')?.state).toBe('ok');

    const caution = (await h.store.latestAssessment(s.issues.caution!.key))!;
    expect(caution.verdict).toBe('SHIP_WITH_CAUTION');
    expect(caution.evidence.some((e) => e.id.startsWith('pm-remediates:'))).toBe(true);

    const safe = (await h.store.latestAssessment(s.issues.safe!.key))!;
    expect(safe.verdict).toBe('SAFE_TO_SHIP');
    expect(safe.score).toBeGreaterThanOrEqual(90);

    // Teamwork Graph write path was exercised for every assessment.
    expect(h.published).toEqual(expect.arrayContaining([target.issueKey, caution.issueKey, safe.issueKey]));
    // Jira link semantics: the seeded blocker shows as "is blocked by" on the target.
    expect(target.graph.edges.some((e) => e.source === `issue:${s.issues.blocker!.key}` || e.target === `issue:${s.issues.blocker!.key}`)).toBe(true);
  });

  it('is idempotent per step (re-running never duplicates issues or pages)', async () => {
    const h = createHarness();
    await seedDemo(h);
    const issues = h.site.issues.size;
    const pages = h.site.pages.size;
    await runDemoStep(h.deps, h.human, 'PAY', 'jira');
    await runDemoStep(h.deps, h.human, 'PAY', 'confluence');
    expect(h.site.issues.size).toBe(issues);
    expect(h.site.pages.size).toBe(pages);
  });

  it('degrades gracefully when the create screen rejects optional fields', async () => {
    const h = createHarness({ rejectCreateFields: ['priority'] });
    const s = await seedDemo(h);
    expect(s.status).toBe('ready');
    expect(s.warnings.some((w) => /created without priority/.test(w))).toBe(true);
    expect(Object.keys(s.issues)).toHaveLength(DEMO_ISSUES.length);
  });

  it('runs Jira-only when Confluence is not installed', async () => {
    const h = createHarness({ confluence: false });
    const s = await seedDemo(h);
    expect(s.status).toBe('ready');
    expect(s.warnings.some((w) => /Confluence unavailable/.test(w))).toBe(true);
    const target = (await h.store.latestAssessment(s.issues.target!.key))!;
    expect(target.verdict).toBe('BLOCKED'); // incident + dependency still block
    expect(target.sources.find((x) => x.source === 'Living ADRs')?.state).toBe('unavailable');
  });

  it('cleanup removes every created artefact and demo row, but keeps real data', async () => {
    const h = createHarness();
    const real = h.site.addIssue({ summary: 'Real customer work', labels: ['payments-ledger'] });
    await h.store.saveFreezeWindow({ id: 'real', name: 'Real freeze', startsAt: 0, endsAt: 1, enforcement: 'soft', reason: 'r', projectKeys: [], services: [], createdBy: 'x', createdAt: 0, isDemo: false });
    await seedDemo(h);
    const report = await cleanupDemo(h.deps);
    expect(report.failures).toEqual([]);
    expect(report.deletedIssues).toHaveLength(DEMO_ISSUES.length);
    expect(report.deletedPages).toHaveLength(DEMO_PAGES.length);
    expect(report.deletedVersion).toBe(true);
    expect(h.site.issueKeysWithLabel(DEMO_LABEL)).toEqual([]);
    expect([...h.site.issues.keys()]).toEqual([real.key]);
    expect(h.site.versions).toEqual([]);
    expect([...h.site.pages.values()].filter((p) => p.labels.includes(DEMO_LABEL))).toEqual([]);
    expect(await h.store.listDemoArtifacts()).toEqual([]);
    expect((await h.store.listFreezeWindows()).map((f) => f.id)).toEqual(['real']);
    expect((await h.store.listAudit()).filter((a) => a.isDemo)).toEqual([]);
    expect((await getDemoState(h.deps)).status).toBe('idle');
    // A fresh seed works after cleanup.
    expect((await seedDemo(h)).status).toBe('ready');
  });

  it('cleanup also sweeps labelled issues left by a partially failed seed', async () => {
    const h = createHarness();
    await runDemoStep(h.deps, h.human, 'PAY', 'prepare');
    const stray = h.site.addIssue({ summary: 'orphan from crashed seed', labels: [DEMO_LABEL] });
    await runDemoStep(h.deps, h.human, 'PAY', 'jira');
    const report = await cleanupDemo(h.deps);
    expect(report.deletedIssues).toContain(stray.key);
    expect(h.site.issueKeysWithLabel(DEMO_LABEL)).toEqual([]);
  });
});
