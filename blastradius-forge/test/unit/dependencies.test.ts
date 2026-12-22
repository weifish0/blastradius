import { describe, expect, it } from 'vitest';
import { analyzeDependencies, dependencyEvidence, findBlockingCycles, hopDistances } from '../../src/domain/dependencies';
import { graph } from '../fixtures';

describe('dependency graph traversal', () => {
  it('computes multi-hop downstream impact following "blocks" direction', () => {
    const g = graph('PAY-1', [['PAY-1', 'PAY-2'], ['PAY-2', 'PAY-3'], ['PAY-3', 'PAY-4'], ['PAY-9', 'PAY-1']]);
    const a = analyzeDependencies(g);
    expect(a.downstream.map((d) => [d.issue.key, d.hops])).toEqual([['PAY-2', 1], ['PAY-3', 2], ['PAY-4', 3]]);
    expect(a.downstream.at(-1)!.via).toEqual(['PAY-1', 'PAY-2', 'PAY-3', 'PAY-4']);
    expect(a.upstreamBlockers.map((b) => b.issue.key)).toEqual(['PAY-9']);
  });

  it('terminates on cycles and reports them once', () => {
    const g = graph('PAY-1', [['PAY-1', 'PAY-2'], ['PAY-2', 'PAY-3'], ['PAY-3', 'PAY-1']]);
    expect(findBlockingCycles(g)).toEqual([['PAY-1', 'PAY-2', 'PAY-3', 'PAY-1']]);
    const a = analyzeDependencies(g);
    expect(a.downstream.map((d) => d.issue.key)).toEqual(['PAY-2', 'PAY-3']);
    const ev = dependencyEvidence(a, 'PAY-1');
    expect(ev.some((e) => e.id === 'dep-cycle:PAY-1|PAY-2|PAY-3')).toBe(true);
  });

  it('handles self-loops, dangling edges and orphans without throwing', () => {
    const g = graph('PAY-1', [['PAY-1', 'PAY-1'], ['PAY-1', 'PAY-2']]);
    g.issues['PAY-77'] = { ...g.issues['PAY-2']!, key: 'PAY-77' }; // orphan: no edge reaches it
    g.edges.push({ from: 'PAY-2', to: 'PAY-404', relation: 'blocks', phrase: 'blocks' }); // dangling target
    const a = analyzeDependencies(g);
    expect(a.orphans).toEqual(['PAY-77']);
    expect(a.downstream.map((d) => d.issue.key)).toEqual(['PAY-2']);
    expect(hopDistances(g).get('PAY-404')).toBe(2);
  });

  it('ignores upstream blockers that are already done', () => {
    const g = graph('PAY-1', [['PAY-5', 'PAY-1']], { 'PAY-5': { statusCategory: 'done', status: 'Done' } });
    expect(analyzeDependencies(g).upstreamBlockers).toEqual([]);
  });

  it('treats a high-priority open direct blocker as a critical blocking finding', () => {
    const g = graph('PAY-1', [['PAY-5', 'PAY-1']], { 'PAY-5': { priority: 'High' } });
    const [e] = dependencyEvidence(analyzeDependencies(g), 'PAY-1');
    expect(e).toMatchObject({ id: 'dep-blocker:PAY-5', severity: 'critical', blocking: true });
  });

  it('caps downstream deductions so huge graphs cannot drive the pillar below zero alone', () => {
    const edges: [string, string][] = Array.from({ length: 30 }, (_, i) => ['PAY-1', `PAY-${i + 2}`]);
    const ev = dependencyEvidence(analyzeDependencies(graph('PAY-1', edges)), 'PAY-1');
    const down = ev.find((e) => e.id === 'dep-downstream:PAY-1')!;
    expect(down.deduction).toBeLessThanOrEqual(40);
  });

  it('relates edges count for reach (hops) but not for blocking direction', () => {
    const g = graph('PAY-1', [['PAY-1', 'PAY-2', 'relates']]);
    const a = analyzeDependencies(g);
    expect(a.hops.get('PAY-2')).toBe(1);
    expect(a.downstream).toEqual([]);
  });
});
