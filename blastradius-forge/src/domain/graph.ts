/**
 * Blast Radius Graph builder: turns the collected context + evidence into a node/edge topology
 * with hop distances, severities, product sources, deep links and critical risk paths.
 */
import { rankSeverity } from './adr';
import type { DependencyAnalysis } from './dependencies';
import type { PostmortemMatch } from './postmortem';
import { serviceTags } from './text';
import type { BlastGraph, ChangeContext, Evidence, GraphEdge, GraphNode, NodeKind, Product, Severity, Verdict } from './types';

export interface GraphInputs {
  evidence: Evidence[];
  deps: DependencyAnalysis;
  verdict: Verdict;
  adrInScope: string[];
  pmMatches: PostmortemMatch[];
}

const MAX_PEOPLE = 8;

export function buildBlastGraph(ctx: ChangeContext, input: GraphInputs): BlastGraph {
  const nodes = new Map<string, GraphNode>();
  const edges = new Map<string, GraphEdge>();
  const evByNode = new Map<string, Evidence[]>();
  for (const e of input.evidence) {
    if (!e.nodeId) continue;
    if (!evByNode.has(e.nodeId)) evByNode.set(e.nodeId, []);
    evByNode.get(e.nodeId)!.push(e);
  }
  const worst = (id: string, fallback: Severity): Severity => {
    const ev = (evByNode.get(id) ?? []).filter((e) => !e.waived);
    if (!ev.length) return fallback;
    return ev.map((e) => e.severity).sort((a, b) => rankSeverity(a) - rankSeverity(b))[0]!;
  };
  const addNode = (n: Omit<GraphNode, 'evidenceIds' | 'severity'> & { severity?: Severity }) => {
    if (nodes.has(n.id)) return nodes.get(n.id)!;
    const node: GraphNode = { ...n, severity: worst(n.id, n.severity ?? 'info'), evidenceIds: (evByNode.get(n.id) ?? []).map((e) => e.id) };
    nodes.set(n.id, node);
    return node;
  };
  const addEdge = (source: string, target: string, relation: string, product: Product) => {
    if (!nodes.has(source) || !nodes.has(target) || source === target) return;
    const id = `${source}->${target}:${relation}`;
    if (edges.has(id)) return;
    const sev = [nodes.get(source)!.severity, nodes.get(target)!.severity].sort((a, b) => rankSeverity(a) - rankSeverity(b))[1]!;
    edges.set(id, { id, source, target, relation, product, severity: nodes.get(target)!.severity === 'info' ? 'info' : sev, critical: false });
  };

  const root = `issue:${ctx.issue.key}`;
  addNode({
    id: root,
    label: ctx.issue.key,
    sublabel: ctx.issue.summary,
    kind: 'change',
    product: 'jira',
    severity: input.verdict === 'BLOCKED' ? 'critical' : input.verdict === 'SHIP_WITH_CAUTION' ? 'medium' : 'low',
    hops: 0,
    url: ctx.issue.url,
    meta: { status: ctx.issue.status, type: ctx.issue.issueType, priority: ctx.issue.priority ?? '' },
  });
  // Root severity is the verdict, not the worst evidence attached to it.
  nodes.get(root)!.severity = input.verdict === 'BLOCKED' ? 'critical' : input.verdict === 'SHIP_WITH_CAUTION' ? 'medium' : 'low';

  // Dependency graph (multi-hop).
  for (const [key, hops] of [...input.deps.hops.entries()].sort((a, b) => a[1] - b[1] || a[0].localeCompare(b[0]))) {
    if (key === ctx.issue.key) continue;
    const issue = ctx.dependencyGraph.issues[key];
    if (!issue) continue;
    addNode({
      id: `issue:${key}`,
      label: key,
      sublabel: issue.summary,
      kind: /epic/i.test(issue.issueType) ? 'epic' : 'issue',
      product: 'jira',
      severity: issue.statusCategory === 'done' ? 'info' : 'low',
      hops,
      url: issue.url,
      meta: { status: issue.status, type: issue.issueType, done: issue.statusCategory === 'done' },
    });
  }
  for (const e of ctx.dependencyGraph.edges) addEdge(`issue:${e.from}`, `issue:${e.to}`, e.phrase, 'jira');
  // Open work directly downstream of the change is the first thing that breaks.
  for (const d of input.deps.downstream) {
    const node = nodes.get(`issue:${d.issue.key}`);
    if (node && node.severity === 'low' && d.hops === 1) node.severity = 'medium';
  }

  // Parent epic and children.
  if (ctx.issue.parent) {
    const p = ctx.issue.parent;
    addNode({ id: `issue:${p.key}`, label: p.key, sublabel: p.summary, kind: 'epic', product: 'jira', severity: 'info', hops: 1, url: p.url, meta: { status: p.status, type: p.issueType } });
    addEdge(`issue:${p.key}`, root, 'parent of', 'jira');
  }
  for (const c of ctx.children) {
    addNode({ id: `issue:${c.key}`, label: c.key, sublabel: c.summary, kind: 'issue', product: 'jira', severity: c.statusCategory === 'done' ? 'info' : 'low', hops: 1, url: c.url, meta: { status: c.status, type: c.issueType } });
    addEdge(root, `issue:${c.key}`, 'parent of', 'jira');
  }

  // Releases.
  for (const v of ctx.issue.fixVersions) {
    addNode({ id: `release:${v.id}`, label: v.name, sublabel: v.releaseDate ? `Release ${v.releaseDate}` : 'Unscheduled release', kind: 'release', product: 'jira', severity: 'info', hops: 1, meta: { released: v.released } });
    addEdge(root, `release:${v.id}`, 'ships in', 'jira');
  }

  // Services act as hubs between the change and operational signals.
  const services = serviceTags(ctx.issue.labels, ctx.issue.components);
  for (const s of services) {
    addNode({ id: `service:${s}`, label: s, sublabel: 'Service', kind: 'service', product: 'blastradius', severity: 'info', hops: 1, meta: {} });
    addEdge(root, `service:${s}`, 'changes', 'blastradius');
  }

  for (const inc of ctx.incidents) {
    const id = `incident:${inc.key}`;
    if (!evByNode.has(id)) continue; // only incidents that produced evidence
    const tags = serviceTags(inc.labels, inc.components).filter((t) => services.includes(t));
    addNode({ id, label: inc.key, sublabel: inc.summary, kind: 'incident', product: inc.source === 'jsm' ? 'jsm' : 'jira', severity: 'medium', hops: tags.length ? 2 : 1, url: inc.url, meta: { priority: inc.priority, status: inc.status } });
    if (tags.length) for (const t of tags) addEdge(`service:${t}`, id, 'active incident', inc.source === 'jsm' ? 'jsm' : 'jira');
    else addEdge(root, id, 'active incident', inc.source === 'jsm' ? 'jsm' : 'jira');
  }

  for (const fw of ctx.freezeWindows) {
    const id = `freeze:${fw.id}`;
    if (!evByNode.has(id)) continue;
    addNode({ id, label: fw.name, sublabel: `${fw.enforcement} freeze`, kind: 'freeze', product: 'blastradius', severity: 'medium', hops: 1, meta: { enforcement: fw.enforcement } });
    addEdge(root, id, 'inside freeze window', 'blastradius');
  }

  // Confluence knowledge.
  const linked = new Set(ctx.linkedPages.map((p) => p.id));
  const pageKind = (k: string): NodeKind => (k === 'adr' ? 'adr' : k === 'postmortem' ? 'postmortem' : k === 'runbook' ? 'runbook' : 'doc');
  for (const p of ctx.linkedPages) {
    addNode({ id: `page:${p.id}`, label: p.title, sublabel: 'Confluence', kind: pageKind(p.kind), product: 'confluence', severity: 'info', hops: 1, url: p.url, meta: { kind: p.kind } });
    addEdge(root, `page:${p.id}`, p.kind === 'adr' ? 'governed by' : 'documented in', 'confluence');
  }
  for (const p of ctx.adrPages) {
    if (!input.adrInScope.includes(p.id) && !evByNode.has(`page:${p.id}`)) continue;
    addNode({ id: `page:${p.id}`, label: p.title, sublabel: 'ADR', kind: 'adr', product: 'confluence', severity: 'info', hops: linked.has(p.id) ? 1 : 2, url: p.url, meta: { kind: 'adr' } });
    const via = services.find((s) => `${p.title} ${p.body}`.toLowerCase().includes(s));
    if (!linked.has(p.id)) addEdge(via ? `service:${via}` : root, `page:${p.id}`, evByNode.has(`page:${p.id}`) ? 'conflicts with' : 'governed by', 'confluence');
  }
  for (const m of input.pmMatches) {
    const id = `page:${m.page.id}`;
    if (!evByNode.has(id)) continue;
    addNode({ id, label: m.page.title, sublabel: 'Postmortem', kind: 'postmortem', product: 'confluence', severity: 'low', hops: 2, url: m.page.url, meta: { similarity: m.similarity, risk: m.risk } });
    const via = m.sharedServices[0];
    addEdge(via ? `service:${via}` : root, id, m.recurringModes.length ? 'recurring failure' : 'similar incident', 'confluence');
  }

  // Teamwork Graph: teams, goals, contributors, related work items.
  const twg = ctx.teamworkGraph;
  for (const t of twg.teams) {
    addNode({ id: `team:${t.id}`, label: t.name, sublabel: 'Team', kind: 'team', product: 'teamwork-graph', severity: 'info', hops: 1, meta: {} });
    addEdge(root, `team:${t.id}`, 'owned by team', 'teamwork-graph');
  }
  for (const g of twg.goals) {
    addNode({ id: `goal:${g.id}`, label: g.name, sublabel: g.status ? `Goal · ${g.status}` : 'Goal', kind: 'goal', product: 'goals', severity: 'info', hops: 1, url: g.url, meta: {} });
    addEdge(root, `goal:${g.id}`, 'contributes to goal', 'teamwork-graph');
  }
  for (const w of twg.relatedWorkItems) {
    const id = w.key ? `issue:${w.key}` : `twg:${w.id}`;
    addNode({ id, label: w.key ?? w.title, sublabel: w.title, kind: 'issue', product: w.key ? 'jira' : 'teamwork-graph', severity: 'info', hops: 1, meta: { via: 'teamwork-graph' } });
    addEdge(root, id, w.relation, 'teamwork-graph');
  }
  for (const c of twg.adrContributors) {
    for (const person of c.people.slice(0, 3)) {
      addNode({ id: `person:${person.accountId}`, label: person.displayName, sublabel: 'ADR owner', kind: 'person', product: 'teamwork-graph', severity: 'info', hops: 2, meta: {} });
      addEdge(`page:${c.pageId}`, `person:${person.accountId}`, 'owned by', 'teamwork-graph');
    }
  }

  // People who own downstream work.
  for (const d of input.deps.downstream.filter((x) => x.issue.assignee).slice(0, MAX_PEOPLE)) {
    const a = d.issue.assignee!;
    addNode({ id: `person:${a.accountId}`, label: a.displayName, sublabel: 'Downstream owner', kind: 'person', product: 'jira', severity: 'info', hops: d.hops + 1, meta: {} });
    addEdge(`issue:${d.issue.key}`, `person:${a.accountId}`, 'assigned to', 'jira');
  }

  // AI agents that ran pre-flight checks.
  if (ctx.preflight.checked && ctx.preflight.agentName) {
    const id = `agent:${ctx.preflight.agentName}`;
    addNode({ id, label: ctx.preflight.agentName, sublabel: 'MCP pre-flight', kind: 'agent', product: 'mcp', severity: 'info', hops: 1, meta: { calls: ctx.preflight.callCount } });
    addEdge(id, root, 'pre-flight checked', 'mcp');
  }
  for (const w of ctx.waivers.filter((x) => x.requestedByType === 'agent' && x.requesterAgent)) {
    const id = `agent:${w.requesterAgent}`;
    addNode({ id, label: w.requesterAgent!, sublabel: 'MCP agent', kind: 'agent', product: 'mcp', severity: 'info', hops: 1, meta: {} });
    addEdge(id, root, 'requested waiver', 'mcp');
  }

  // Critical risk paths: shortest paths from the change to every critical/high node.
  const adj = new Map<string, { to: string; edge: string }[]>();
  for (const e of edges.values()) {
    if (!adj.has(e.source)) adj.set(e.source, []);
    if (!adj.has(e.target)) adj.set(e.target, []);
    adj.get(e.source)!.push({ to: e.target, edge: e.id });
    adj.get(e.target)!.push({ to: e.source, edge: e.id });
  }
  const parent = new Map<string, { from: string; edge: string }>();
  const seen = new Set([root]);
  const queue = [root];
  while (queue.length) {
    const cur = queue.shift()!;
    for (const n of (adj.get(cur) ?? []).slice().sort((a, b) => a.to.localeCompare(b.to))) {
      if (seen.has(n.to)) continue;
      seen.add(n.to);
      parent.set(n.to, { from: cur, edge: n.edge });
      queue.push(n.to);
    }
  }
  const criticalPaths: string[][] = [];
  for (const node of [...nodes.values()].filter((n) => n.id !== root && (n.severity === 'critical' || n.severity === 'high')).sort((a, b) => rankSeverity(a.severity) - rankSeverity(b.severity) || a.id.localeCompare(b.id))) {
    const path = [node.id];
    let cur = node.id;
    while (parent.has(cur)) {
      const p = parent.get(cur)!;
      edges.get(p.edge)!.critical = true;
      cur = p.from;
      path.unshift(cur);
    }
    if (path[0] === root) criticalPaths.push(path);
  }

  // Recompute hops on the final topology so every node has a true BFS distance from the change.
  const dist = new Map<string, number>([[root, 0]]);
  const q2 = [root];
  while (q2.length) {
    const cur = q2.shift()!;
    for (const n of adj.get(cur) ?? []) {
      if (!dist.has(n.to)) {
        dist.set(n.to, dist.get(cur)! + 1);
        q2.push(n.to);
      }
    }
  }
  for (const n of nodes.values()) n.hops = dist.get(n.id) ?? n.hops;

  const nodeList = [...nodes.values()].sort((a, b) => a.hops - b.hops || rankSeverity(a.severity) - rankSeverity(b.severity) || a.id.localeCompare(b.id));
  const edgeList = [...edges.values()].sort((a, b) => a.id.localeCompare(b.id));
  const products = [...new Set(nodeList.map((n) => n.product))].sort() as Product[];
  return {
    nodes: nodeList,
    edges: edgeList,
    criticalPaths,
    stats: {
      nodeCount: nodeList.length,
      edgeCount: edgeList.length,
      maxHops: Math.max(0, ...nodeList.map((n) => n.hops)),
      downstreamIssues: input.deps.downstream.length,
      teamsAffected: twg.teams.length,
      peopleAffected: nodeList.filter((n) => n.kind === 'person').length,
      productsTouched: products,
    },
  };
}
