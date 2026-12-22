/**
 * Dependency & downstream blast radius analysis over the Jira link graph.
 * Cycle-safe BFS, multi-hop, tolerant of orphan nodes and dangling edges.
 */
import { priorityRank } from './classify';
import type { DependencyGraph, Evidence, IssueRef, PersonRef, Severity } from './types';

export interface DependencyAnalysis {
  hops: Map<string, number>;
  downstream: { issue: IssueRef; hops: number; via: string[] }[];
  upstreamBlockers: { issue: IssueRef; hops: number; path: string[] }[];
  epics: IssueRef[];
  owners: PersonRef[];
  cycles: string[][];
  orphans: string[];
}

function undirectedAdjacency(graph: DependencyGraph): Map<string, Set<string>> {
  const adj = new Map<string, Set<string>>();
  const add = (a: string, b: string) => {
    if (!adj.has(a)) adj.set(a, new Set());
    adj.get(a)!.add(b);
  };
  for (const e of graph.edges) {
    add(e.from, e.to);
    add(e.to, e.from);
  }
  return adj;
}

/** Breadth-first hop distance from the root over the undirected link graph. */
export function hopDistances(graph: DependencyGraph): Map<string, number> {
  const adj = undirectedAdjacency(graph);
  const hops = new Map<string, number>([[graph.root, 0]]);
  const queue = [graph.root];
  while (queue.length) {
    const cur = queue.shift()!;
    const d = hops.get(cur)!;
    for (const next of [...(adj.get(cur) ?? [])].sort()) {
      if (!hops.has(next)) {
        hops.set(next, d + 1);
        queue.push(next);
      }
    }
  }
  return hops;
}

/** Follow directed "blocks" edges from `start`; returns reachable nodes with the path taken. */
function directedReach(graph: DependencyGraph, start: string, forward: boolean): Map<string, string[]> {
  const out = new Map<string, string[]>();
  const queue: [string, string[]][] = [[start, [start]]];
  const seen = new Set([start]);
  while (queue.length) {
    const [cur, path] = queue.shift()!;
    const nexts = graph.edges
      .filter((e) => e.relation === 'blocks' && (forward ? e.from === cur : e.to === cur))
      .map((e) => (forward ? e.to : e.from))
      .sort();
    for (const n of nexts) {
      if (seen.has(n)) continue;
      seen.add(n);
      const p = [...path, n];
      out.set(n, p);
      queue.push([n, p]);
    }
  }
  return out;
}

/** Detect directed cycles in "blocks" edges (Tarjan-lite via DFS colouring). */
export function findBlockingCycles(graph: DependencyGraph): string[][] {
  const adj = new Map<string, string[]>();
  for (const e of graph.edges.filter((x) => x.relation === 'blocks')) {
    if (!adj.has(e.from)) adj.set(e.from, []);
    adj.get(e.from)!.push(e.to);
  }
  const colour = new Map<string, 0 | 1 | 2>();
  const stack: string[] = [];
  const cycles: string[][] = [];
  const seenCycle = new Set<string>();
  const visit = (n: string) => {
    colour.set(n, 1);
    stack.push(n);
    for (const m of (adj.get(n) ?? []).slice().sort()) {
      const c = colour.get(m) ?? 0;
      if (c === 0) visit(m);
      else if (c === 1) {
        const cycle = stack.slice(stack.indexOf(m));
        const key = [...cycle].sort().join('>');
        if (!seenCycle.has(key)) {
          seenCycle.add(key);
          cycles.push([...cycle, m]);
        }
      }
    }
    stack.pop();
    colour.set(n, 2);
  };
  for (const n of [...adj.keys()].sort()) if ((colour.get(n) ?? 0) === 0) visit(n);
  return cycles;
}

export function analyzeDependencies(graph: DependencyGraph): DependencyAnalysis {
  const hops = hopDistances(graph);
  const down = directedReach(graph, graph.root, true);
  const up = directedReach(graph, graph.root, false);
  const issueOf = (k: string) => graph.issues[k];
  const downstream = [...down.entries()]
    .map(([k, via]) => ({ issue: issueOf(k), hops: via.length - 1, via }))
    .filter((d): d is { issue: IssueRef; hops: number; via: string[] } => Boolean(d.issue))
    .sort((a, b) => a.hops - b.hops || a.issue.key.localeCompare(b.issue.key));
  const upstreamBlockers = [...up.entries()]
    .map(([k, path]) => ({ issue: issueOf(k), hops: path.length - 1, path: [...path].reverse() }))
    .filter((d): d is { issue: IssueRef; hops: number; path: string[] } => Boolean(d.issue) && d.issue!.statusCategory !== 'done')
    .sort((a, b) => a.hops - b.hops || a.issue.key.localeCompare(b.issue.key));
  const epicKeys = new Set<string>();
  const epics: IssueRef[] = [];
  for (const d of downstream) {
    if (/epic/i.test(d.issue.issueType) && !epicKeys.has(d.issue.key)) {
      epicKeys.add(d.issue.key);
      epics.push(d.issue);
    }
  }
  const owners = new Map<string, PersonRef>();
  for (const d of downstream) if (d.issue.assignee) owners.set(d.issue.assignee.accountId, d.issue.assignee);
  const orphans = Object.keys(graph.issues).filter((k) => !hops.has(k));
  return {
    hops,
    downstream,
    upstreamBlockers,
    epics,
    owners: [...owners.values()].sort((a, b) => a.displayName.localeCompare(b.displayName)),
    cycles: findBlockingCycles(graph),
    orphans,
  };
}

export function dependencyEvidence(analysis: DependencyAnalysis, rootKey: string): Evidence[] {
  const ev: Evidence[] = [];
  for (const b of analysis.upstreamBlockers.slice(0, 5)) {
    const direct = b.hops === 1;
    const severity: Severity = direct ? (priorityRank(b.issue.priority) <= 2 ? 'critical' : 'high') : 'medium';
    ev.push({
      id: `dep-blocker:${b.issue.key}`,
      pillar: 'dependencies',
      severity,
      title: direct ? `Blocked by unresolved ${b.issue.key}` : `Transitively blocked by ${b.issue.key}`,
      detail: `${b.issue.key} “${b.issue.summary}” is ${b.issue.status}. Path: ${b.path.join(' → ')}.`,
      source: 'jira',
      url: b.issue.url,
      nodeId: `issue:${b.issue.key}`,
      blocking: direct,
      deduction: direct ? (severity === 'critical' ? 45 : 32) : 12,
    });
  }
  const open = analysis.downstream.filter((d) => d.issue.statusCategory !== 'done');
  if (open.length) {
    const weight = open.reduce((s, d) => s + 9 / Math.max(1, d.hops), 0);
    const severity: Severity = open.length >= 6 ? 'high' : open.length >= 3 ? 'medium' : 'low';
    ev.push({
      id: `dep-downstream:${rootKey}`,
      pillar: 'dependencies',
      severity,
      title: `${open.length} downstream work item${open.length === 1 ? '' : 's'} in the blast radius`,
      detail: `Shipping ${rootKey} directly affects ${open
        .slice(0, 6)
        .map((d) => `${d.issue.key}${d.hops > 1 ? ` (${d.hops} hops)` : ''}`)
        .join(', ')}${open.length > 6 ? ` and ${open.length - 6} more` : ''}.`,
      source: 'jira',
      nodeId: `issue:${rootKey}`,
      blocking: false,
      deduction: Math.min(40, Math.round(weight)),
    });
  }
  if (analysis.epics.length) {
    ev.push({
      id: `dep-epics:${rootKey}`,
      pillar: 'dependencies',
      severity: analysis.epics.length >= 2 ? 'medium' : 'low',
      title: `${analysis.epics.length} downstream epic${analysis.epics.length === 1 ? '' : 's'} affected`,
      detail: analysis.epics.map((e) => `${e.key} “${e.summary}”`).join('; '),
      source: 'jira',
      url: analysis.epics[0]?.url,
      nodeId: analysis.epics[0] ? `issue:${analysis.epics[0].key}` : undefined,
      blocking: false,
      deduction: analysis.epics.length >= 2 ? 10 : 5,
    });
  }
  if (analysis.owners.length >= 3) {
    ev.push({
      id: `dep-owners:${rootKey}`,
      pillar: 'dependencies',
      severity: 'medium',
      title: `Cross-team impact: ${analysis.owners.length} owners downstream`,
      detail: `Notify ${analysis.owners.map((o) => o.displayName).join(', ')} before shipping.`,
      source: 'jira',
      blocking: false,
      deduction: 8,
    });
  }
  for (const cycle of analysis.cycles.slice(0, 2)) {
    ev.push({
      id: `dep-cycle:${[...new Set(cycle)].sort().join('|')}`,
      pillar: 'dependencies',
      severity: 'medium',
      title: 'Circular blocking dependency',
      detail: `Jira links form a cycle: ${cycle.join(' → ')}. Nothing in this loop can ship first.`,
      source: 'jira',
      nodeId: `issue:${cycle[0]}`,
      blocking: false,
      deduction: 10,
    });
  }
  return ev;
}
