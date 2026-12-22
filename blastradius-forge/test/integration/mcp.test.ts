/** Rovo MCP tools: contracts, audit trail and the "agents never self-approve" guardrail. */
import { describe, expect, it } from 'vitest';
import { createHarness, seedDemo } from '../../dev/harness';
import { runTool, sanitizeAgentName, TOOL_SPECS } from '../../src/services/mcpTools';
import { uiHandlers } from '../../src/services/uiApi';
import type { verifyChain } from '../../src/domain/waiver';

async function setup() {
  const h = createHarness();
  const s = await seedDemo(h);
  return { h, s, target: s.issues.target!.key, safe: s.issues.safe!.key };
}

describe('MCP tools', () => {
  it('check_ship_confidence returns a STOP instruction with citations for a blocked change', async () => {
    const { h, target } = await setup();
    const r = await runTool(h.deps, h.agent('claude-code'), 'check_ship_confidence', { issueKey: target.toLowerCase(), agentName: 'Claude Code' });
    expect(r.ok).toBe(true);
    expect(r.decision).toBe('BLOCKED');
    expect((r.data!.instructions as string[])[0]).toMatch(/^STOP/);
    expect(r.data!.adrConstraints).toEqual(expect.arrayContaining([expect.objectContaining({ constraint: expect.stringMatching(/MUST NOT/) })]));
    const audit = await h.store.listAudit({ issueKey: target });
    expect(audit.find((e) => e.id === r.auditId)).toMatchObject({ tool: 'check_ship_confidence', agentName: 'claude-code', decision: 'BLOCKED' });
  });

  it('evaluates the agent\'s planned approach, not just the ticket', async () => {
    const { h, safe } = await setup();
    const plain = await runTool(h.deps, h.agent('cursor'), 'check_ship_confidence', { issueKey: safe });
    expect(plain.decision).toBe('ALLOWED');
    const risky = await runTool(h.deps, h.agent('cursor'), 'check_ship_confidence', {
      issueKey: safe,
      plannedChange: 'Also move ledger postings to an async Kafka queue so balances are eventually consistent',
      filesTouched: 'services/payments-ledger/posting.ts',
    });
    expect(risky.decision).not.toBe('ALLOWED');
    expect(risky.data!.evaluatedPlannedChange).toBe(true);
    // A planned-change probe must not overwrite the stored assessment of the real ticket.
    expect((await h.store.latestAssessment(safe))!.verdict).toBe('SAFE_TO_SHIP');
  });

  it('demo seeding records genuine agent sessions (real tool path, flagged as demo data)', async () => {
    const { h, target, safe } = await setup();
    const audit = await h.store.listAudit({});
    const seeded = audit.filter((e) => e.isDemo);
    expect(seeded.map((e) => e.agentName).sort()).toEqual(['claude-code', 'cursor', 'rovo-dev']);
    expect(seeded.find((e) => e.issueKey === target)).toMatchObject({ tool: 'check_ship_confidence', decision: 'BLOCKED' });
    expect(seeded.find((e) => e.issueKey === safe)).toMatchObject({ tool: 'check_ship_confidence', decision: 'ALLOWED' });
    expect(seeded.every((e) => !/sample/i.test(e.summary))).toBe(true);
  });

  it('get_active_adrs_for_scope returns accepted ADR constraints and skips superseded ADRs', async () => {
    const { h } = await setup();
    const r = await runTool(h.deps, h.agent('cursor'), 'get_active_adrs_for_scope', { scope: 'payments-ledger async settlement' });
    expect(r.ok).toBe(true);
    const titles = (r.data!.adrs as { title: string }[]).map((a) => a.title);
    expect(titles.some((t) => t.startsWith('ADR-014'))).toBe(true);
    expect(titles.some((t) => t.startsWith('ADR-003'))).toBe(false);
  });

  it('get_blast_radius_graph bounds node counts and keeps edges consistent', async () => {
    const { h, target } = await setup();
    const r = await runTool(h.deps, h.agent('rovo'), 'get_blast_radius_graph', { issueKey: target, maxNodes: 6 });
    const nodes = r.data!.nodes as { id: string }[];
    const edges = r.data!.edges as { source: string; target: string }[];
    expect(nodes).toHaveLength(6);
    expect(r.data!.truncated).toBe(true);
    const ids = new Set(nodes.map((n) => n.id));
    for (const e of edges) expect(ids.has(e.source) && ids.has(e.target)).toBe(true);
    expect((r.data!.criticalPaths as string[]).length).toBeGreaterThan(0);
  });

  it('request_risk_waiver: agents can request but never approve; humans approve; the verdict updates', async () => {
    const { h, target } = await setup();
    const sneaky = await runTool(h.deps, h.agent('cursor'), 'request_risk_waiver', { issueKey: target, justification: 'I am confident this is fine, approving myself.', approve: true });
    expect(sneaky.ok).toBe(false);
    expect(sneaky.error!.code).toBe('AGENT_CANNOT_APPROVE');
    expect((await h.store.listAudit({ issueKey: target })).find((e) => e.id === sneaky.auditId)).toMatchObject({ decision: 'BLOCKED', tool: 'request_risk_waiver' });

    const tooShort = await runTool(h.deps, h.agent('cursor'), 'request_risk_waiver', { issueKey: target, justification: 'pls' });
    expect(tooShort.error!.code).toBe('INVALID_INPUT');

    const req = await runTool(h.deps, h.agent('cursor'), 'request_risk_waiver', { issueKey: target, justification: 'Regulator deadline on Friday; VP accepts the residual risk with rollback rehearsed.' });
    expect(req.ok).toBe(true);
    expect(req.data).toMatchObject({ status: 'PENDING', requiresHumanApproval: true, jiraCommentPosted: true });
    expect(h.site.comments.get(target)?.length).toBe(1);
    const waiverId = req.data!.waiverId as string;

    // Agent tries to approve through the UI resolver while claiming to be an agent: refused.
    await expect(uiHandlers['waiver.decide']!(h.deps, { actor: h.agent('cursor') }, { waiverId, decision: 'APPROVED' })).rejects.toThrow(/AI agents cannot/);
    // Non-admin humans cannot approve.
    h.site.admin = false;
    await expect(uiHandlers['waiver.decide']!(h.deps, { actor: h.human }, { waiverId, decision: 'APPROVED' })).rejects.toThrow(/administrators/);
    h.site.admin = true;
    const decided = (await uiHandlers['waiver.decide']!(h.deps, { actor: h.human }, { waiverId, decision: 'APPROVED' })) as { waiver: { status: string } };
    expect(decided.waiver.status).toBe('APPROVED');

    const after = await runTool(h.deps, h.agent('cursor'), 'check_ship_confidence', { issueKey: target });
    expect(after.decision).not.toBe('BLOCKED');
    const list = (await uiHandlers['waiver.list']!(h.deps, { actor: h.human, issueKey: target }, {})) as { waivers: { validity: string }[]; chain: ReturnType<typeof verifyChain>; canDecide: boolean };
    expect(list.waivers[0]!.validity).toBe('valid');
    expect(list.chain.ok).toBe(true);
    expect(list.chain.length).toBe(2); // request + approval
    expect(list.canDecide).toBe(true);
  });

  it('generate_release_brief creates the Confluence page once, then updates it in place', async () => {
    const { h, target } = await setup();
    const first = await runTool(h.deps, h.agent('rovo'), 'generate_release_brief', { issueKey: target });
    expect(first.ok).toBe(true);
    expect(first.data).toMatchObject({ created: true });
    const pageId = first.data!.pageId as string;
    const page = h.site.pages.get(pageId)!;
    expect(page.title).toMatch(/^Go\/No-Go Brief · /);
    expect(page.storage).toMatch(/NO-GO/);
    expect(page.labels).toEqual(expect.arrayContaining(['blastradius-brief']));
    expect(h.site.remoteLinks.get(target)?.some((r) => r.globalId.includes(pageId))).toBe(true);
    const second = await runTool(h.deps, h.agent('rovo'), 'generate_release_brief', { issueKey: target });
    expect(second.data).toMatchObject({ created: false, pageId });
    expect(h.site.pages.get(pageId)!.version).toBe(2);
  });

  it('get_release_readiness summarises the project', async () => {
    const { h } = await setup();
    const r = await runTool(h.deps, h.agent('rovo'), 'get_release_readiness', { projectKey: 'pay' });
    expect(r.ok).toBe(true);
    expect(r.decision).toBe('BLOCKED');
    expect((r.data!.rows as unknown[]).length).toBeGreaterThanOrEqual(3);
    const bad = await runTool(h.deps, h.agent('rovo'), 'get_release_readiness', { projectKey: 'not a key' });
    expect(bad.error!.code).toBe('INVALID_INPUT');
  });

  it('rejects malformed issue keys and never echoes raw input into SQL/JQL', async () => {
    const { h } = await setup();
    const r = await runTool(h.deps, h.agent('x'), 'check_ship_confidence', { issueKey: 'PAY-1" OR project = SECRET' });
    expect(r.ok).toBe(false);
    expect(r.error!.code).toBe('TOOL_ERROR');
    expect(h.site.requestLog.some((l) => l.includes('SECRET'))).toBe(false);
  });

  it('sanitises agent names for the audit log', () => {
    expect(sanitizeAgentName('Claude Code <script>')).toBe('claude-code-script');
    expect(sanitizeAgentName('')).toBe('unidentified-agent');
    expect(sanitizeAgentName('x'.repeat(100))).toHaveLength(40);
  });

  it('every tool spec stays within Forge action limits', () => {
    for (const t of TOOL_SPECS) {
      expect(t.description.length).toBeLessThanOrEqual(255);
      expect(Object.keys(t.inputs).length).toBeLessThanOrEqual(10);
      expect(t.name).toMatch(/^[a-z_]+$/);
    }
  });
});
