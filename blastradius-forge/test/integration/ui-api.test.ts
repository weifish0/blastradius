/** Custom UI resolver handlers: validation, authorization and macro binding. */
import { describe, expect, it } from 'vitest';
import { createHarness, seedDemo } from '../../dev/harness';
import { uiHandlers, type UiContext } from '../../src/services/uiApi';

const call = (h: ReturnType<typeof createHarness>, name: string, payload: Record<string, unknown> = {}, ctx: Partial<UiContext> = {}) =>
  uiHandlers[name]!(h.deps, { actor: h.human, projectKey: 'PAY', ...ctx }, payload) as Promise<any>; // eslint-disable-line @typescript-eslint/no-explicit-any

describe('UI resolver API', () => {
  it('bootstrap reports admin capability and seeds built-in policy rules', async () => {
    const h = createHarness();
    const b = await call(h, 'bootstrap', {}, { moduleKey: 'blastradius-command-center' });
    expect(b).toMatchObject({ isAdmin: true, projectKey: 'PAY', demo: { status: 'idle' } });
    expect((await h.store.listAdrRules()).filter((r) => r.source === 'builtin').length).toBeGreaterThanOrEqual(4);
    h.site.admin = false;
    expect((await call(h, 'bootstrap')).isAdmin).toBe(false);
  });

  it('only project admins can change freezes, policy rules or run the demo', async () => {
    const h = createHarness({ admin: false });
    const freeze = { name: 'Holiday freeze', startsAt: h.clock.now, endsAt: h.clock.now + 86_400_000 };
    await expect(call(h, 'freeze.save', { freeze })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(call(h, 'adr.rule.save', { rule: { name: 'No mainframe', conflictsWith: ['mainframe'] } })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(call(h, 'demo.step', { step: 'prepare' })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(call(h, 'demo.cleanup')).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(h.site.versions).toEqual([]);
  });

  it('validates freeze windows', async () => {
    const h = createHarness();
    const now = h.clock.now;
    await expect(call(h, 'freeze.save', { freeze: { name: 'x', startsAt: now, endsAt: now + 1 } })).rejects.toThrow(/3–120/);
    await expect(call(h, 'freeze.save', { freeze: { name: 'Backwards', startsAt: now, endsAt: now - 1 } })).rejects.toThrow(/end after/);
    await expect(call(h, 'freeze.save', { freeze: { name: 'Forever', startsAt: now, endsAt: now + 200 * 86_400_000 } })).rejects.toThrow(/120 days/);
    const ok = await call(h, 'freeze.save', { freeze: { name: 'Year-end', startsAt: now, endsAt: now + 86_400_000, projectKeys: 'pay, bad key!', services: ['Payments-Ledger'], enforcement: 'soft' } });
    expect(ok.freeze).toMatchObject({ projectKeys: ['PAY'], services: ['payments-ledger'], enforcement: 'soft' });
  });

  it('custom policy rules immediately affect assessments; built-ins cannot be deleted', async () => {
    const h = createHarness();
    const issue = h.site.addIssue({ summary: 'Call the mainframe directly from checkout', assignee: h.site.me, description: 'Behind a feature flag.' });
    const { rule } = await call(h, 'adr.rule.save', { rule: { name: 'No mainframe calls', conflictsWith: 'mainframe', severity: 'critical' } });
    const scan = await call(h, 'assessment.scan', { issueKey: issue.key });
    expect(scan.assessment.blockers.map((b: { id: string }) => b.id)).toContain(`rule:${rule.id}:kw:mainframe`);
    await call(h, 'adr.overview');
    const builtin = (await h.store.listAdrRules()).find((r) => r.source === 'builtin')!;
    await expect(call(h, 'adr.rule.delete', { id: builtin.id })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(await call(h, 'adr.rule.delete', { id: rule.id })).toEqual({ deleted: rule.id });
  });

  it('assessment.get serves a cached assessment until it goes stale', async () => {
    const h = createHarness();
    const issue = h.site.addIssue({ summary: 'Small copy change', assignee: h.site.me });
    const first = await call(h, 'assessment.get', { issueKey: issue.key });
    expect(first.cached).toBe(false);
    const second = await call(h, 'assessment.get', { issueKey: issue.key });
    expect(second.cached).toBe(true);
    await h.store.markStale([issue.key]);
    expect((await call(h, 'assessment.get', { issueKey: issue.key })).cached).toBe(false);
  });

  it('Confluence macro binds to an issue via config, stored binding or page title', async () => {
    const h = createHarness();
    const s = await seedDemo(h);
    const target = s.issues.target!.key;
    expect(await call(h, 'macro.resolve', { contentId: '55', localId: 'm1' })).toEqual({ bound: false });
    const byTitle = await call(h, 'macro.resolve', { contentId: '55', localId: 'm1', pageTitle: `Release review for ${target}` });
    expect(byTitle).toMatchObject({ bound: true, issueKey: target });
    await call(h, 'macro.bind', { contentId: '55', localId: 'm1', issueKey: s.issues.safe!.key });
    expect((await call(h, 'macro.resolve', { contentId: '55', localId: 'm1' })).assessment.verdict).toBe('SAFE_TO_SHIP');
    await expect(call(h, 'macro.bind', { contentId: '55', issueKey: 'nope' })).rejects.toThrow(/not a valid Jira issue key/);
  });

  it('mcp.tryTool runs the real tool path as an audited simulator agent', async () => {
    const h = createHarness();
    const s = await seedDemo(h);
    const r = await call(h, 'mcp.tryTool', { tool: 'check_ship_confidence', input: { issueKey: s.issues.target!.key } });
    expect(r.decision).toBe('BLOCKED');
    const overview = await call(h, 'mcp.overview', {}, { appId: '1234abcd-0000-4000-8000-000000000000' });
    expect(overview.setup.url).toBe('https://mcp.atlassian.com/forge/1234abcd-0000-4000-8000-000000000000');
    expect(overview.stats.agents.map((a: { name: string }) => a.name)).toContain('console-simulator');
    await expect(call(h, 'mcp.tryTool', { tool: 'drop_tables' })).rejects.toThrow(/Unknown tool/);
  });

  it('readiness board lists assessed and unscanned work, and batch scans are capped', async () => {
    const h = createHarness();
    await seedDemo(h);
    const board = await call(h, 'board.get', {});
    expect(board.rows.length).toBeGreaterThanOrEqual(3);
    expect(board.unassessed.length).toBeGreaterThan(0);
    expect(board.versions.map((v: { name: string }) => v.name)).toContain('Payments 2.4');
    const keys = board.unassessed.map((i: { key: string }) => i.key);
    const scanned = await call(h, 'board.scan', { issueKeys: keys });
    expect(scanned.results.length).toBeLessThanOrEqual(4);
    expect(scanned.results.every((r: { verdict?: string }) => r.verdict)).toBe(true);
  });

  it('non-admin users can request pending waivers but cannot self-approve immediately', async () => {
    const h = createHarness({ admin: true });
    const s = await seedDemo(h);
    const target = s.issues.target!.key;
    h.site.admin = false;
    await expect(
      call(h, 'waiver.request', { issueKey: target, justification: 'Attempting to bypass admin approval on blocked change.', expiresInHours: 24, approveNow: true }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    const pending = await call(h, 'waiver.request', { issueKey: target, justification: 'Requesting human admin approval with rollback plan ready.', expiresInHours: 24, approveNow: false });
    expect(pending.waiver.status).toBe('PENDING');
    await expect(call(h, 'waiver.decide', { waiverId: pending.waiver.id, decision: 'APPROVED' })).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('waiver validity flips to stale-snapshot in panel payloads after material issue edits', async () => {
    const h = createHarness({ admin: true });
    const s = await seedDemo(h);
    const target = s.issues.target!.key;
    const { waiver } = await call(h, 'waiver.request', { issueKey: target, justification: 'Approved with staged canary rollout and rollback guardrails.', expiresInHours: 48, approveNow: true });
    expect(waiver.status).toBe('APPROVED');
    const before = await call(h, 'assessment.scan', { issueKey: target });
    expect(before.waivers.find((w: { id: string }) => w.id === waiver.id)?.validity).toBe('valid');

    // Materially edit the issue after approval: both scoring evidence and waiver list must report stale-snapshot.
    h.site.issues.get(target)!.description += '\nAlso drop the foreign key constraint during rollout.';
    const after = await call(h, 'assessment.scan', { issueKey: target });
    expect(after.waivers.find((w: { id: string }) => w.id === waiver.id)?.validity).toBe('stale-snapshot');
    expect(after.assessment.evidence.some((e: { id: string }) => e.id === `waiver-invalid:${waiver.id}`)).toBe(true);
  });
});
