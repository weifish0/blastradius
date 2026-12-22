/**
 * Teamwork Graph adapter.
 *
 * READ  — curated GraphQL queries via `requestTeamworkGraph` (asUser only): work-item goals, work-item
 *         hierarchy (blocks / blocked-by / linked / parent / child), the owner's teams and ADR contributors.
 * WRITE — BlastRadius assessments are published as `atlassian:document` objects through the
 *         `graph:connector` module (`@forge/teamwork-graph` setObjects), see services/twgPublisher.ts.
 *
 * Teamwork Graph is in preview and frequently returns HTTP 200 with `errors[]` or silently-empty data
 * when a scope is missing, so every call is classified and reported transparently instead of thrown.
 */
import type { GoalRef, PersonRef, TeamRef, TeamworkGraphContext } from '../domain/types';
import type { GraphHttp, GraphResult } from '../platform/http';

/* eslint-disable @typescript-eslint/no-explicit-any */

export const ari = {
  issue: (cloudId: string, issueId: string) => `ari:cloud:jira:${cloudId}:issue/${issueId}`,
  page: (cloudId: string, pageId: string) => `ari:cloud:confluence:${cloudId}:page/${pageId}`,
  user: (accountId: string) => `ari:cloud:identity::user/${accountId}`,
  tail: (value: string) => value.split('/').pop() ?? value,
};

export const QUERIES = {
  goals: {
    name: 'blastradius_workItemGoals',
    rich: `query blastradius_workItemGoals($id: ID!) { jiraWorkItemGoals(id: $id, first: 10) { edges { node { __typename ... on AtlassianGoal { id name url } } } } }`,
    minimal: `query blastradius_workItemGoals($id: ID!) { jiraWorkItemGoals(id: $id, first: 10) { edges { node { __typename ... on AtlassianGoal { id } } } } }`,
  },
  hierarchy: {
    name: 'blastradius_workItemHierarchy',
    rich: `query blastradius_workItemHierarchy($id: ID!) { jiraWorkItemHierarchy(id: $id, kinds: [BLOCKS, BLOCKED_BY, LINKED, PARENT, CHILD], first: 25) { edges { node { __typename ... on JiraWorkItem { id title } } } } }`,
    minimal: `query blastradius_workItemHierarchy($id: ID!) { jiraWorkItemHierarchy(id: $id, kinds: [BLOCKS, BLOCKED_BY, LINKED, PARENT, CHILD], first: 25) { edges { node { __typename ... on JiraWorkItem { id } } } } }`,
  },
  teams: {
    name: 'blastradius_ownerTeams',
    rich: `query blastradius_ownerTeams($userId: ID!) { atlassianUserInTeams(userId: $userId, first: 10) { edges { node { __typename ... on AtlassianTeam { id displayName } } } } }`,
    minimal: `query blastradius_ownerTeams($userId: ID!) { atlassianUserInTeams(userId: $userId, first: 10) { edges { node { __typename ... on AtlassianTeam { id } } } } }`,
  },
  contributors: {
    name: 'blastradius_pageContributors',
    rich: `query blastradius_pageContributors($id: ID!) { confluencePageContributors(id: $id, first: 10) { edges { node { __typename ... on AtlassianUser { id name } } } } }`,
    minimal: `query blastradius_pageContributors($id: ID!) { confluencePageContributors(id: $id, first: 10) { edges { node { __typename ... on AtlassianUser { id } } } } }`,
  },
} as const;

type QueryDef = (typeof QUERIES)[keyof typeof QUERIES];

export type GraphCallOutcome =
  | { kind: 'ok'; nodes: any[] }
  | { kind: 'error'; reason: 'schema' | 'auth' | 'rate-limit' | 'operation-name' | 'not-enabled' | 'unknown'; message: string };

export type GraphCallError = Extract<GraphCallOutcome, { kind: 'error' }>;

export function classifyGraphErrors(res: GraphResult): GraphCallError | undefined {
  if (res.status === 401 || res.status === 403) return { kind: 'error', reason: 'auth', message: `HTTP ${res.status}: Teamwork Graph scopes not granted or Rovo not enabled` };
  if (res.status === 429) return { kind: 'error', reason: 'rate-limit', message: 'Teamwork Graph rate limit reached' };
  if (res.status === 404) return { kind: 'error', reason: 'not-enabled', message: 'Teamwork Graph endpoint not available on this site' };
  const errs = res.errors ?? [];
  if (!errs.length) return undefined;
  const msg = errs.map((e) => e.message).join('; ').slice(0, 300);
  const codes = errs.map((e) => String(e.extensions?.code ?? e.extensions?.classification ?? '')).join(' ');
  if (/operation name/i.test(msg)) return { kind: 'error', reason: 'operation-name', message: msg };
  if (/RATE_LIMIT/i.test(codes + msg)) return { kind: 'error', reason: 'rate-limit', message: msg };
  if (/FieldUndefined|ValidationError|Validation error|Cannot query field|Unknown type|undefined field/i.test(codes + msg)) return { kind: 'error', reason: 'schema', message: msg };
  if (/UNAUTHENTICATED|UNAUTHORIZED|FORBIDDEN|scope/i.test(codes + msg)) return { kind: 'error', reason: 'auth', message: msg };
  if (res.data && Object.values(res.data).some((v) => v !== null && v !== undefined)) return undefined; // partial data is still useful
  return { kind: 'error', reason: 'unknown', message: msg };
}

function edgesOf(data: Record<string, unknown> | null | undefined): any[] {
  if (!data) return [];
  const root = Object.values(data)[0] as any;
  return ((root?.edges ?? []) as any[]).map((e) => e?.node).filter(Boolean);
}

/** Run a curated query; on schema drift retry with the minimal selection set. */
export async function runCurated(http: GraphHttp, def: QueryDef, variables: Record<string, unknown>): Promise<GraphCallOutcome> {
  let res = await http.query(def.rich, variables, def.name);
  let err = classifyGraphErrors(res);
  if (err?.reason === 'schema') {
    res = await http.query(def.minimal, variables, def.name);
    err = classifyGraphErrors(res);
  }
  if (err) return err;
  return { kind: 'ok', nodes: edgesOf(res.data) };
}

export interface TwgRequest {
  cloudId?: string;
  issueId: string;
  assigneeAccountId?: string;
  adrPageIds: string[];
}

export async function collectTeamworkGraph(http: GraphHttp | undefined, req: TwgRequest): Promise<TeamworkGraphContext> {
  const empty: TeamworkGraphContext = { state: 'skipped', detail: '', teams: [], goals: [], relatedWorkItems: [], adrContributors: [] };
  if (!http) return { ...empty, detail: 'Teamwork Graph is not available in this execution context (requires a user session).' };
  if (!req.cloudId) return { ...empty, state: 'unavailable', detail: 'Cloud ID unknown — cannot build ARIs for Teamwork Graph.' };

  const issueAri = ari.issue(req.cloudId, req.issueId);
  const calls: Promise<[string, GraphCallOutcome]>[] = [
    runCurated(http, QUERIES.goals, { id: issueAri }).then((o) => ['goals', o]),
    runCurated(http, QUERIES.hierarchy, { id: issueAri }).then((o) => ['hierarchy', o]),
  ];
  if (req.assigneeAccountId) calls.push(runCurated(http, QUERIES.teams, { userId: ari.user(req.assigneeAccountId) }).then((o) => ['teams', o]));
  for (const pageId of req.adrPageIds.slice(0, 2)) calls.push(runCurated(http, QUERIES.contributors, { id: ari.page(req.cloudId!, pageId) }).then((o) => [`contributors:${pageId}`, o]));

  const settled = await Promise.allSettled(calls);
  const ctx: TeamworkGraphContext = { ...empty, state: 'ok' };
  const failures: string[] = [];
  let okCalls = 0;
  for (const s of settled) {
    if (s.status === 'rejected') {
      failures.push(String((s.reason as Error)?.message ?? s.reason).slice(0, 120));
      continue;
    }
    const [name, outcome] = s.value;
    if (outcome.kind === 'error') {
      failures.push(`${name.split(':')[0]}: ${outcome.reason}`);
      continue;
    }
    okCalls++;
    if (name === 'goals') ctx.goals = outcome.nodes.map(toGoal).filter((g): g is GoalRef => Boolean(g));
    else if (name === 'hierarchy') ctx.relatedWorkItems = outcome.nodes.filter((n) => n.id).map((n) => ({ id: String(n.id), title: n.title ?? `Work item ${ari.tail(String(n.id))}`, relation: 'related via Teamwork Graph' }));
    else if (name === 'teams') ctx.teams = outcome.nodes.map(toTeam).filter((t): t is TeamRef => Boolean(t));
    else if (name.startsWith('contributors:')) {
      const people = outcome.nodes.map(toPerson).filter((p): p is PersonRef => Boolean(p));
      if (people.length) ctx.adrContributors.push({ pageId: name.split(':')[1]!, people });
    }
  }
  const found = ctx.goals.length + ctx.teams.length + ctx.relatedWorkItems.length + ctx.adrContributors.length;
  if (okCalls === 0) {
    ctx.state = 'unavailable';
    ctx.detail = `Teamwork Graph queries failed (${failures.join('; ')}). Scores use Jira/Confluence REST context only.`;
  } else if (failures.length) {
    ctx.state = 'degraded';
    ctx.detail = `${okCalls}/${settled.length} graph queries succeeded; ${found} relationships found. Failed: ${failures.join('; ')}.`;
  } else {
    ctx.detail = found ? `${found} relationships: ${ctx.goals.length} goals, ${ctx.teams.length} teams, ${ctx.relatedWorkItems.length} related work items, ${ctx.adrContributors.length} ADR owner sets.` : 'Connected — no goal/team relationships recorded for this work item yet.';
  }
  return ctx;
}

function toGoal(n: any): GoalRef | undefined {
  if (!n?.id) return undefined;
  return { id: String(n.id), name: n.name ?? `Goal ${ari.tail(String(n.id)).slice(0, 8)}`, url: n.url ?? undefined };
}

function toTeam(n: any): TeamRef | undefined {
  if (!n?.id) return undefined;
  return { id: String(n.id), name: n.displayName ?? n.name ?? `Team ${ari.tail(String(n.id)).slice(0, 8)}` };
}

function toPerson(n: any): PersonRef | undefined {
  if (!n?.id) return undefined;
  return { accountId: ari.tail(String(n.id)), displayName: n.name ?? n.displayName ?? 'ADR contributor' };
}
