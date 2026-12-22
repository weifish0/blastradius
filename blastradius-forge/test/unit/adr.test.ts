import { describe, expect, it } from 'vitest';
import { analyzeAdrs, parseAdr, RELEVANCE_THRESHOLD, scopeAdrs } from '../../src/domain/adr';
import type { AdrRule } from '../../src/domain/types';
import { ACID_ADR, NOW, page } from '../fixtures';

const acid = page('100', 'ADR-014: Strict ACID Ledger', ACID_ADR, ['adr', 'payments-ledger']);
const change = (text: string, extra: Partial<Parameters<typeof analyzeAdrs>[0]> = {}) => ({ text, services: ['payments-ledger'], linkedPageIds: [], ...extra });

describe('parseAdr', () => {
  it('extracts normative constraints and skips Context sections', () => {
    const parsed = parseAdr(acid);
    expect(parsed.status).toBe('accepted');
    expect(parsed.constraints.map((c) => c.force)).toEqual(['MUST', 'MUST_NOT']);
    expect(parsed.constraints.every((c) => c.section === 'Decision')).toBe(true);
    expect(parsed.constraints[1]!.concepts).toContain('eventual-consistency');
  });
});

describe('analyzeAdrs', () => {
  it('flags an eventually-consistent change against an ACID ADR as a critical blocker', () => {
    const r = analyzeAdrs(change('Move ledger postings to an async Kafka pipeline; balances become eventually consistent', { linkedPageIds: ['100'] }), [acid], []);
    const e = r.evidence.find((x) => x.id === 'adr:100:eventual-consistency');
    expect(e).toBeDefined();
    expect(e!.severity).toBe('critical');
    expect(e!.blocking).toBe(true);
    expect(e!.snippet).toMatch(/MUST NOT rely on eventual consistency/);
    expect(e!.citation).toContain('Decision');
  });

  it('detects conflicts expressed with different words (semantic tension, not keyword match)', () => {
    const r = analyzeAdrs(change('We will reconcile later with a nightly reconciliation job instead of committing in-line'), [acid], []);
    expect(r.evidence.some((e) => e.id === 'adr:100:eventual-consistency')).toBe(true);
  });

  it('does not flag a change that adopts the mandated concept', () => {
    const r = analyzeAdrs(change('Wrap refund postings in a single ACID transaction for the payments-ledger'), [acid], []);
    expect(r.evidence).toEqual([]);
  });

  it('ignores ADRs that are out of scope', () => {
    const unrelated = page('200', 'ADR-020: Marketing CMS', '<h2>Decision</h2><p>Pages MUST be cached at the CDN.</p>', ['adr']);
    const r = analyzeAdrs({ text: 'Rename button label on settings screen', services: ['web-settings'], linkedPageIds: [] }, [unrelated], []);
    expect(r.inScope).toEqual([]);
    expect(r.evidence).toEqual([]);
  });

  it('ignores superseded ADRs but reports when the issue still links one', () => {
    const old = page('300', 'ADR-003: Session cache', '<p>Status: Superseded by ADR-014</p><h2>Decision</h2><p>Balances MUST be served from the session cache.</p>', ['adr']);
    const r = analyzeAdrs(change('Serve balances via read-your-writes from the ledger', { linkedPageIds: ['300'] }), [old], []);
    expect(r.ignoredSuperseded.map((p) => p.page.id)).toEqual(['300']);
    expect(r.evidence.map((e) => e.id)).toEqual(['adr-superseded:300']);
    expect(r.evidence[0]!.deduction).toBe(0);
  });

  it('downgrades findings from proposed ADRs one level', () => {
    const proposed = page('400', 'ADR-030: ACID ledger (draft)', ACID_ADR.replace('Accepted', 'Proposed'), ['adr', 'payments-ledger']);
    const r = analyzeAdrs(change('balances become eventually consistent', { linkedPageIds: ['400'] }), [proposed], []);
    expect(r.evidence[0]!.severity).toBe('high');
    expect(r.evidence[0]!.blocking).toBe(false);
  });

  it('applies org-level policy rules when no concrete ADR page cites the concept', () => {
    const rule: AdrRule = { id: 'r1', name: 'No plaintext PII', description: 'Sensitive data must be encrypted.', protects: ['encryption'], conflictsWith: ['plaintext-sensitive-data'], severity: 'critical', enabled: true, source: 'custom', createdAt: NOW, isDemo: false };
    const r = analyzeAdrs(change('Log the card number in plaintext for debugging'), [], [rule]);
    expect(r.evidence.map((e) => e.id)).toEqual(['rule:r1:plaintext-sensitive-data']);
    expect(r.evidence[0]!.blocking).toBe(true);
  });

  it('ranks linked + same-service ADRs above the threshold', () => {
    const [m] = scopeAdrs(change('unrelated words', { linkedPageIds: ['100'] }), [parseAdr(acid)]);
    expect(m!.relevance).toBeGreaterThanOrEqual(0.95);
    expect(m!.reasons).toEqual(expect.arrayContaining(['linked from the Jira issue', 'covers service payments-ledger']));
    expect(RELEVANCE_THRESHOLD).toBeLessThan(m!.relevance);
  });

  it('caps findings per ADR page at three', () => {
    const many = page('500', 'ADR-099: Everything', `<h2>Decision</h2><ul>${['eventual consistency', 'plaintext', 'big bang', 'drop column', 'direct sql'].map((c) => `<li>Teams MUST NOT use ${c}.</li>`).join('')}</ul>`, ['adr', 'payments-ledger']);
    const r = analyzeAdrs(change('eventual consistency, plaintext logs, big bang cutover, drop column, direct sql', { linkedPageIds: ['500'] }), [many], []);
    expect(r.evidence.filter((e) => e.id.startsWith('adr:500:')).length).toBe(3);
  });
});
