/** Blast Radius Graph topology: cycles, multi-hop reach, orphans, dedupe and deterministic output. */
import { describe, expect, it } from 'vitest';
import { assess } from '../../src/domain/scoring';
import type { BlastGraph, ChangeContext, PersonRef } from '../../src/domain/types';
import { context, graph, NOW, snapshot } from '../fixtures';

const build = (ctx: ChangeContext): BlastGraph => assess(ctx, { now: NOW, trigger: 'manual' }).graph;
const node = (g: BlastGraph, id: string) => g.nodes.find((n) => n.id === id);

function expectConsistent(g: BlastGraph) {
  const ids = new Set(g.nodes.map((n) => n.id));
  expect(ids.size).toBe(g.nodes.length); // no duplicate nodes
  expect(new Set(g.edges.map((e) => e.id)).size).toBe(g.edges.length); // no duplicate edges
  for (const e of g.edges) {
    expect(ids.has(e.source) && ids.has(e.target)).toBe(true);
    expect(e.source).not.toBe(e.target);
  }
}

describe('blast radius graph', () => {
  it('terminates on dependency cycles and keeps the shortest hop distance', () => {
    const g = build(context({ issue: snapshot({ key: 'PAY-2' }), dependencyGraph: graph('PAY-2', [['PAY-2', 'PAY-5'], ['PAY-5', 'PAY-6'], ['PAY-6', 'PAY-2']]) }));
    expectConsistent(g);
    expect(node(g, 'issue:PAY-5')?.hops).toBe(1);
    // PAY-6 is 2 hops downstream via PAY-5 but also blocks PAY-2 directly: the shortest distance wins.
    expect(node(g, 'issue:PAY-6')?.hops).toBe(1);
    expect(g.nodes.filter((n) => n.id === 'issue:PAY-2')).toHaveLength(1);
    expect(node(g, 'issue:PAY-2')?.kind).toBe('change');
  });

  it('follows multi-hop chains and reports maxHops', () => {
    const chain = graph('PAY-1', [['PAY-1', 'PAY-2'], ['PAY-2', 'PAY-3'], ['PAY-3', 'PAY-4'], ['PAY-4', 'PAY-5']]);
    const g = build(context({ issue: snapshot({ key: 'PAY-1' }), dependencyGraph: chain }));
    expectConsistent(g);
    expect([2, 3, 4, 5].map((n) => node(g, `issue:PAY-${n}`)?.hops)).toEqual([1, 2, 3, 4]);
    expect(g.stats.maxHops).toBeGreaterThanOrEqual(4);
    expect(g.stats.downstreamIssues).toBe(4);
  });

  it('drops orphans and dangling edges instead of drawing disconnected nodes', () => {
    const dg = graph('PAY-1', [['PAY-1', 'PAY-2']]);
    dg.issues['PAY-77'] = { ...dg.issues['PAY-2']!, key: 'PAY-77' }; // orphan: nothing reaches it
    dg.edges.push({ from: 'PAY-2', to: 'PAY-404', relation: 'blocks', phrase: 'blocks' }); // target never fetched
    const g = build(context({ issue: snapshot({ key: 'PAY-1' }), dependencyGraph: dg }));
    expectConsistent(g);
    expect(node(g, 'issue:PAY-77')).toBeUndefined();
    expect(node(g, 'issue:PAY-404')).toBeUndefined();
    // Every non-root node must be reachable from the change.
    const adj = new Map<string, string[]>();
    for (const e of g.edges) {
      adj.set(e.source, [...(adj.get(e.source) ?? []), e.target]);
      adj.set(e.target, [...(adj.get(e.target) ?? []), e.source]);
    }
    const seen = new Set(['issue:PAY-1']);
    const queue = ['issue:PAY-1'];
    while (queue.length) {
      for (const n of adj.get(queue.shift()!) ?? []) {
        if (seen.has(n)) continue;
        seen.add(n);
        queue.push(n);
      }
    }
    expect(g.nodes.every((n) => seen.has(n.id))).toBe(true);
  });

  it('merges a person who owns several downstream items into one node', () => {
    const riley: PersonRef = { accountId: 'acc-riley', displayName: 'Riley' } as PersonRef;
    const dg = graph('PAY-1', [['PAY-1', 'PAY-2'], ['PAY-1', 'PAY-3']], { 'PAY-2': { assignee: riley }, 'PAY-3': { assignee: riley } });
    const g = build(context({ issue: snapshot({ key: 'PAY-1' }), dependencyGraph: dg }));
    expectConsistent(g);
    expect(g.nodes.filter((n) => n.id === 'person:acc-riley')).toHaveLength(1);
    expect(g.edges.filter((e) => e.target === 'person:acc-riley')).toHaveLength(2);
    expect(g.stats.peopleAffected).toBe(1);
  });

  it('is deterministic regardless of the order Jira returned links in', () => {
    const edges: [string, string][] = [['PAY-1', 'PAY-2'], ['PAY-1', 'PAY-3'], ['PAY-3', 'PAY-4'], ['PAY-2', 'PAY-4'], ['PAY-9', 'PAY-1']];
    const a = build(context({ issue: snapshot({ key: 'PAY-1' }), dependencyGraph: graph('PAY-1', edges) }));
    const b = build(context({ issue: snapshot({ key: 'PAY-1' }), dependencyGraph: graph('PAY-1', [...edges].reverse()) }));
    expect(b.nodes.map((n) => [n.id, n.hops, n.severity])).toEqual(a.nodes.map((n) => [n.id, n.hops, n.severity]));
    expect(b.edges.map((e) => e.id).sort()).toEqual(a.edges.map((e) => e.id).sort());
    expect(b.criticalPaths).toEqual(a.criticalPaths);
  });
});
