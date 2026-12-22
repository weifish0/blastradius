/**
 * Cross-product context collector.
 *
 * Gathers everything the scoring engine needs from Jira, Confluence, Jira Service Management, Teamwork
 * Graph and BlastRadius' own Forge SQL state. Each source is isolated: a failing or missing product
 * degrades that source (reported in `sources[]`) instead of failing the whole assessment.
 */
import { cqlString, getPage, searchPages } from '../adapters/confluence';
import { getIssue, getIssueLinksOnly, getRemoteLinks, jqlString, listIssueTypeNames, searchIssues, searchRaw, toIssueRef } from '../adapters/jira';
import { collectTeamworkGraph } from '../adapters/teamworkGraph';
import { normalize, serviceTags, tokenize } from '../domain/text';
import type { ChangeContext, ConfluencePageRef, DependencyEdge, DependencyGraph, IncidentRef, IssueLinkRef, IssueRef, Product, SourceStatus, TeamworkGraphContext } from '../domain/types';
import { describeError, requestJson } from '../platform/http';
import { resolveSiteUrl, SETTINGS, type Deps } from './deps';

export interface CollectOptions {
  proposedChange?: string;
  maxHops?: number;
  maxIssues?: number;
  /** Per-source time box. A slow product degrades to "unavailable" instead of stalling the assessment. */
  sourceTimeoutMs?: number;
}

/** Leaves headroom inside Forge's 25 s resolver limit for scoring, persistence and the UI round trip. */
export const DEFAULT_SOURCE_TIMEOUT_MS = 9_000;

export class SourceTimeoutError extends Error {
  constructor(readonly ms: number) {
    super(`timed out after ${(ms / 1000).toFixed(ms % 1000 ? 1 : 0)} s`);
  }
}

/** Resolve `p` or reject with SourceTimeoutError after `ms`; the timer never outlives the race. */
export async function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([p, new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new SourceTimeoutError(ms)), ms)))]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function relationOf(type: string): DependencyEdge['relation'] {
  const t = type.toLowerCase();
  if (t.includes('block')) return 'blocks';
  if (t.includes('relat')) return 'relates';
  if (t.includes('dupl')) return 'duplicates';
  if (t.includes('clon')) return 'clones';
  return 'other';
}

/** Convert a link observed on `fromKey` into a directed edge. */
export function edgeFromLink(fromKey: string, link: IssueLinkRef): DependencyEdge {
  const relation = relationOf(link.type);
  if (relation === 'blocks') {
    // outward on X: "X blocks Y"; inward on X: "X is blocked by Y" → Y blocks X.
    return link.direction === 'outward'
      ? { from: fromKey, to: link.issue.key, relation, phrase: 'blocks' }
      : { from: link.issue.key, to: fromKey, relation, phrase: 'blocks' };
  }
  if (relation === 'relates') {
    const [a, b] = [fromKey, link.issue.key].sort() as [string, string];
    return { from: a, to: b, relation, phrase: 'relates to' };
  }
  // Normalise to the outward reading so the same link seen from either side yields one edge.
  const phrase = relation === 'other' ? link.type.toLowerCase() : relation;
  return link.direction === 'outward' ? { from: fromKey, to: link.issue.key, relation, phrase } : { from: link.issue.key, to: fromKey, relation, phrase };
}

/** Bounded multi-hop BFS over Jira issue links. Beyond hop 1 only blocking edges are followed. */
export async function traverseDependencies(
  deps: Deps,
  root: IssueRef,
  rootLinks: IssueLinkRef[],
  siteUrl: string,
  maxHops: number,
  maxIssues: number,
): Promise<DependencyGraph> {
  const issues: Record<string, IssueRef> = { [root.key]: root };
  const edges = new Map<string, DependencyEdge>();
  const addEdge = (e: DependencyEdge) => {
    const k = e.relation === 'relates' ? `${[e.from, e.to].sort().join('|')}|relates` : `${e.from}|${e.to}|${e.relation}`;
    if (!edges.has(k)) edges.set(k, e);
  };
  for (const l of rootLinks) {
    issues[l.issue.key] = l.issue;
    addEdge(edgeFromLink(root.key, l));
  }
  let frontier = rootLinks.filter((l) => relationOf(l.type) === 'blocks').map((l) => l.issue.key);
  const visited = new Set([root.key]);
  let truncated = false;
  for (let hop = 1; hop < maxHops && frontier.length; hop++) {
    const next: string[] = [];
    const batch = [...new Set(frontier)].filter((k) => !visited.has(k)).sort();
    for (const k of batch) visited.add(k);
    const room = maxIssues - Object.keys(issues).length;
    if (room <= 0) {
      truncated = true;
      break;
    }
    const results = await Promise.allSettled(batch.slice(0, Math.max(0, Math.min(batch.length, 12))).map((k) => getIssueLinksOnly(deps.jira, k, siteUrl)));
    if (batch.length > 12) truncated = true;
    for (const r of results) {
      if (r.status !== 'fulfilled') continue;
      const { ref, links } = r.value;
      issues[ref.key] = { ...issues[ref.key], ...ref };
      for (const l of links) {
        if (relationOf(l.type) !== 'blocks') continue;
        if (!issues[l.issue.key]) {
          if (Object.keys(issues).length >= maxIssues) {
            truncated = true;
            continue;
          }
          issues[l.issue.key] = l.issue;
        }
        addEdge(edgeFromLink(ref.key, l));
        if (!visited.has(l.issue.key)) next.push(l.issue.key);
      }
    }
    frontier = next;
  }
  return { root: root.key, issues, edges: [...edges.values()].sort((a, b) => `${a.from}${a.to}`.localeCompare(`${b.from}${b.to}`)), truncated };
}

interface SourceRun<T> {
  value: T;
  status: SourceStatus;
}

async function runSource<T>(source: string, product: Product, fallback: T, fn: () => Promise<{ value: T; detail: string; state?: SourceStatus['state'] }>, timeoutMs = DEFAULT_SOURCE_TIMEOUT_MS): Promise<SourceRun<T>> {
  const t0 = Date.now();
  try {
    const r = await withTimeout(fn(), timeoutMs);
    return { value: r.value, status: { source, product, state: r.state ?? 'ok', detail: r.detail, latencyMs: Date.now() - t0 } };
  } catch (err) {
    return { value: fallback, status: { source, product, state: 'unavailable', detail: describeError(err), latencyMs: Date.now() - t0 } };
  }
}

/** Build a CQL text clause from the most distinctive terms of the change. */
export function searchTerms(summary: string, services: string[]): string[] {
  const svc = services.map((s) => s.replace(/-/g, ' '));
  const words = tokenize(summary).filter((w) => w.length > 4);
  return [...new Set([...svc, ...words])].slice(0, 5);
}

async function findPages(deps: Deps, siteUrl: string, kindClause: string, terms: string[], limit: number): Promise<{ hits: { id: string }[]; usedTerms: boolean }> {
  if (terms.length) {
    const textClause = terms.map((t) => `text ~ ${cqlString(t)}`).join(' OR ');
    const hits = await searchPages(deps.confluence, `type = page AND (${kindClause}) AND (${textClause}) ORDER BY lastmodified DESC`, siteUrl, limit);
    if (hits.length) return { hits, usedTerms: true };
  }
  return { hits: await searchPages(deps.confluence, `type = page AND (${kindClause}) ORDER BY lastmodified DESC`, siteUrl, limit), usedTerms: false };
}

const ADR_CQL = 'label = "adr" OR label = "architecture-decision" OR title ~ "ADR"';
const PM_CQL = 'label = "postmortem" OR label = "post-mortem" OR label = "incident-review" OR title ~ "postmortem" OR title ~ "post-mortem"';

async function fetchPages(deps: Deps, siteUrl: string, ids: string[], via: ConfluencePageRef['discoveredVia']): Promise<ConfluencePageRef[]> {
  const settled = await Promise.allSettled(ids.map((id) => getPage(deps.confluence, id, siteUrl, via)));
  return settled.filter((s): s is PromiseFulfilledResult<ConfluencePageRef> => s.status === 'fulfilled').map((s) => s.value);
}

async function probeJsm(deps: Deps): Promise<boolean> {
  const cached = await deps.store.getSetting<{ present: boolean; at: number }>(SETTINGS.jsmProbe);
  if (cached && deps.now() - cached.at < 6 * 3_600_000) return cached.present;
  let present: boolean;
  try {
    const res = await deps.jira.request('/rest/servicedeskapi/servicedesk?limit=1');
    present = res.ok;
  } catch {
    present = false;
  }
  await deps.store.setSetting(SETTINGS.jsmProbe, { present, at: deps.now() });
  return present;
}

export async function collectIncidents(deps: Deps, siteUrl: string): Promise<{ value: IncidentRef[]; detail: string; state?: SourceStatus['state'] }> {
  const [jsm, typeNames] = await Promise.all([probeJsm(deps), listIssueTypeNames(deps.jira).catch(() => [] as string[])]);
  const incidentTypes = typeNames.filter((n) => /incident/i.test(n));
  const clauses: string[] = [];
  if (incidentTypes.length) clauses.push(`issuetype in (${incidentTypes.map(jqlString).join(', ')})`);
  clauses.push('labels in ("incident", "outage", "sev1", "sev2", "p1-incident")');
  const jql = `(${clauses.join(' OR ')}) AND statusCategory != Done ORDER BY priority ASC, created DESC`;
  const raw = await searchRaw(deps.jira, jql, ['summary', 'status', 'priority', 'issuetype', 'labels', 'components', 'created', 'project'], 30);
  const incidents: IncidentRef[] = raw.map((r) => {
    const ref = toIssueRef(r, siteUrl);
    const isJsmType = /incident/i.test(ref.issueType) && (jsm || (r.fields.project as { projectTypeKey?: string } | undefined)?.projectTypeKey === 'service_desk');
    return { key: ref.key, summary: ref.summary, priority: ref.priority ?? 'Medium', status: ref.status, source: isJsmType ? 'jsm' : 'jira', labels: ref.labels, components: ref.components, url: ref.url, created: r.fields.created as string | undefined };
  });
  const mode = jsm ? 'Jira Service Management detected' : 'JSM not installed — using Jira incident labels/issue types';
  return { value: incidents, detail: `${incidents.length} open incident${incidents.length === 1 ? '' : 's'} · ${mode}`, state: jsm ? 'ok' : 'degraded' };
}

export async function collectContext(deps: Deps, issueKey: string, opts: CollectOptions = {}): Promise<ChangeContext> {
  const siteUrl = await resolveSiteUrl(deps);
  const t0 = Date.now();
  const core = await getIssue(deps.jira, issueKey, siteUrl);
  const issue = core.snapshot;
  const services = serviceTags(issue.labels, issue.components);
  const terms = searchTerms(`${issue.summary} ${opts.proposedChange ?? ''}`, services);
  const sources: SourceStatus[] = [{ source: 'Jira issue', product: 'jira', state: 'ok', detail: `${issue.key} · ${core.links.length} links · ${issue.fixVersions.length} fix versions`, latencyMs: Date.now() - t0 }];

  const tmo = opts.sourceTimeoutMs ?? DEFAULT_SOURCE_TIMEOUT_MS;
  const [depRun, childRun, linkedRun, adrRun, pmRun, incRun, stateRun] = await Promise.all([
    runSource('Dependency graph', 'jira', { root: issue.key, issues: { [issue.key]: issue }, edges: [], truncated: false } as DependencyGraph, async () => {
      const g = await traverseDependencies(deps, issue, core.links, siteUrl, opts.maxHops ?? 3, opts.maxIssues ?? 40);
      return { value: g, detail: `${Object.keys(g.issues).length - 1} linked work items · ${g.edges.length} edges${g.truncated ? ' (truncated)' : ''}` };
    }, tmo),
    runSource('Child work items', 'jira', core.subtasks, async () => {
      const kids = await searchIssues(deps.jira, `parent = ${jqlString(issue.key)} ORDER BY key ASC`, siteUrl, 25);
      const merged = new Map([...core.subtasks, ...kids].map((k) => [k.key, k]));
      return { value: [...merged.values()], detail: `${merged.size} children` };
    }, tmo),
    runSource('Linked Confluence pages', 'confluence', [] as ConfluencePageRef[], async () => {
      const links = await getRemoteLinks(deps.jira, issue.key);
      const ids = [...new Set(links.map((l) => l.confluencePageId).filter((x): x is string => Boolean(x)))].slice(0, 8);
      const pages = await fetchPages(deps, siteUrl, ids, 'remote-link');
      return { value: pages, detail: `${pages.length} of ${links.length} remote links resolved to Confluence pages` };
    }, tmo),
    runSource('Living ADRs', 'confluence', [] as ConfluencePageRef[], async () => {
      const registry = (await deps.store.listRegistry()).filter((r) => r.kind === 'adr').map((r) => r.pageId);
      const { hits, usedTerms } = await findPages(deps, siteUrl, ADR_CQL, terms, 10);
      const ids = [...new Set([...hits.map((h) => h.id), ...registry])].slice(0, 10);
      const pages = (await fetchPages(deps, siteUrl, ids, 'cql-search')).filter((p) => p.kind === 'adr');
      return { value: pages, detail: `${pages.length} ADR${pages.length === 1 ? '' : 's'} evaluated (${usedTerms ? 'scoped CQL search' : 'all ADRs'}${registry.length ? ` + ${registry.length} registry` : ''})` };
    }, tmo),
    runSource('Postmortems', 'confluence', [] as ConfluencePageRef[], async () => {
      const { hits } = await findPages(deps, siteUrl, PM_CQL, terms, 6);
      const pages = (await fetchPages(deps, siteUrl, hits.map((h) => h.id), 'cql-search')).filter((p) => p.kind === 'postmortem');
      return { value: pages, detail: `${pages.length} postmortem${pages.length === 1 ? '' : 's'} matched by CQL` };
    }, tmo),
    runSource('Incidents', 'jsm', [] as IncidentRef[], () => collectIncidents(deps, siteUrl), tmo),
    runSource('BlastRadius state', 'blastradius', null as null | Awaited<ReturnType<typeof loadState>>, async () => {
      const s = await loadState(deps, issue.key);
      return { value: s, detail: `${s.freezeWindows.length} freeze windows · ${s.adrRules.length} policy rules · ${s.waivers.length} waivers · ${s.preflight.callCount} MCP pre-flight calls` };
    }, tmo),
  ]);
  sources.push(depRun.status, childRun.status, linkedRun.status, adrRun.status, pmRun.status, incRun.status, stateRun.status);

  // ADR pages linked from the issue are always evaluated, even if CQL search missed them.
  const linkedAdrs = linkedRun.value.filter((p) => p.kind === 'adr');
  const adrPages = [...new Map([...adrRun.value, ...linkedAdrs].map((p) => [p.id, p])).values()];
  const linkedPms = linkedRun.value.filter((p) => p.kind === 'postmortem');
  const postmortemPages = [...new Map([...pmRun.value, ...linkedPms].map((p) => [p.id, p])).values()];

  const twgT0 = Date.now();
  let twg: TeamworkGraphContext;
  try {
    const rankedAdrIds = [...linkedAdrs, ...adrPages.filter((p) => services.some((s) => normalize(`${p.title} ${p.body}`).includes(s)))].map((p) => p.id);
    twg = await withTimeout(collectTeamworkGraph(deps.graph, { cloudId: deps.cloudId, issueId: issue.id, assigneeAccountId: issue.assignee?.accountId, adrPageIds: [...new Set(rankedAdrIds)] }), tmo);
  } catch (err) {
    twg = { state: 'unavailable', detail: describeError(err), teams: [], goals: [], relatedWorkItems: [], adrContributors: [] };
  }
  // Resolve keys for graph-related work items that REST links did not reveal.
  twg.relatedWorkItems = twg.relatedWorkItems.filter((w) => !Object.values(depRun.value.issues).some((i) => w.id.endsWith(`/${i.id}`)));
  if (twg.relatedWorkItems.length) {
    const ids = twg.relatedWorkItems.map((w) => w.id.split('/').pop()!).filter((x) => /^\d+$/.test(x)).slice(0, 10);
    if (ids.length) {
      try {
        const found = await searchIssues(deps.jira, `id in (${ids.join(',')})`, siteUrl, 10);
        twg.relatedWorkItems = twg.relatedWorkItems.map((w) => {
          const m = found.find((f) => w.id.endsWith(`/${f.id}`));
          return m ? { ...w, key: m.key, title: m.summary } : w;
        });
      } catch {
        /* keep ARI-only entries */
      }
    }
  }
  sources.push({ source: 'Teamwork Graph', product: 'teamwork-graph', state: twg.state, detail: twg.detail, latencyMs: Date.now() - twgT0 });

  const state = stateRun.value ?? { freezeWindows: [], adrRules: [], waivers: [], preflight: { checked: false, callCount: 0 } };
  return {
    issue,
    links: core.links,
    children: childRun.value.filter((c) => c.key !== issue.key),
    dependencyGraph: depRun.value,
    linkedPages: linkedRun.value,
    adrPages,
    postmortemPages,
    incidents: incRun.value.filter((i) => i.key !== issue.key),
    freezeWindows: state.freezeWindows,
    adrRules: state.adrRules,
    waivers: state.waivers,
    preflight: state.preflight,
    teamworkGraph: twg,
    proposedChange: opts.proposedChange?.slice(0, 4000),
    sources,
    collectedAt: deps.now(),
    siteUrl,
  };
}

async function loadState(deps: Deps, issueKey: string) {
  const [freezeWindows, adrRules, waivers, preflight] = await Promise.all([
    deps.store.listFreezeWindows(),
    deps.store.listAdrRules(),
    deps.store.listWaivers({ issueKey, limit: 50 }),
    deps.store.preflightFor(issueKey),
  ]);
  return { freezeWindows, adrRules: adrRules.filter((r) => r.enabled), waivers, preflight };
}

/** Exposed for the readiness board: cheap JQL listing of open work in a project / release. */
export async function listProjectIssues(deps: Deps, projectKey: string, fixVersion?: string): Promise<IssueRef[]> {
  const siteUrl = await resolveSiteUrl(deps);
  const clauses = [`project = ${jqlString(projectKey)}`, 'statusCategory != Done'];
  if (fixVersion) clauses.push(`fixVersion = ${jqlString(fixVersion)}`);
  return searchIssues(deps.jira, `${clauses.join(' AND ')} ORDER BY priority ASC, updated DESC`, siteUrl, 50);
}

export async function listProjectVersions(deps: Deps, projectKey: string): Promise<{ id: string; name: string; releaseDate?: string; released: boolean }[]> {
  const raw = await requestJson<{ id: string; name: string; releaseDate?: string; released?: boolean; archived?: boolean }[]>(deps.jira, `/rest/api/3/project/${encodeURIComponent(projectKey)}/versions`);
  return (raw ?? []).filter((v) => !v.archived).map((v) => ({ id: String(v.id), name: v.name, releaseDate: v.releaseDate, released: Boolean(v.released) }));
}
