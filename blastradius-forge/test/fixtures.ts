/** Pure-domain fixtures for unit tests (no HTTP, no store). */
import { classifyPage } from '../src/domain/classify';
import { htmlSections, htmlToText } from '../src/domain/text';
import type { ChangeContext, ConfluencePageRef, DependencyGraph, FreezeWindow, IncidentRef, IssueRef, IssueSnapshot } from '../src/domain/types';

export const NOW = Date.UTC(2026, 11, 18, 9, 0, 0);
export const DAY = 86_400_000;
export const SITE = 'https://example.atlassian.net';

export function ref(key: string, over: Partial<IssueRef> = {}): IssueRef {
  return { key, id: String(1000 + Number(key.split('-')[1] ?? 0)), summary: `Issue ${key}`, status: 'To Do', statusCategory: 'new', priority: 'Medium', issueType: 'Story', labels: [], components: [], url: `${SITE}/browse/${key}`, ...over };
}

export function snapshot(over: Partial<IssueSnapshot> = {}): IssueSnapshot {
  return {
    ...ref('PAY-1'),
    summary: 'Add merchant reference column to CSV export',
    description: 'Additive change behind a feature flag. Rollback plan: disable the flag.',
    projectKey: 'PAY',
    fixVersions: [],
    assignee: { accountId: 'u1', displayName: 'Dev One' },
    ...over,
  };
}

export function page(id: string, title: string, storage: string, labels: string[] = [], over: Partial<ConfluencePageRef> = {}): ConfluencePageRef {
  return {
    id,
    title,
    url: `${SITE}/wiki/pages/${id}`,
    labels,
    body: htmlToText(storage),
    sections: htmlSections(storage),
    lastModified: new Date(NOW - 30 * DAY).toISOString(),
    kind: classifyPage(title, labels),
    discoveredVia: 'cql-search',
    ...over,
  };
}

export function incident(key: string, over: Partial<IncidentRef> = {}): IncidentRef {
  return { key, summary: `Incident ${key}`, priority: 'Highest', status: 'Open', source: 'jira', labels: ['incident'], components: [], url: `${SITE}/browse/${key}`, ...over };
}

export function freeze(over: Partial<FreezeWindow> = {}): FreezeWindow {
  return { id: 'f1', name: 'Holiday freeze', startsAt: NOW - DAY, endsAt: NOW + 5 * DAY, enforcement: 'hard', reason: 'Peak traffic', projectKeys: ['PAY'], services: [], createdBy: 'u0', createdAt: NOW - 10 * DAY, isDemo: false, ...over };
}

export function graph(root: string, edges: [string, string, ('blocks' | 'relates' | 'parent' | 'child')?][], issues: Record<string, Partial<IssueRef>> = {}): DependencyGraph {
  const keys = new Set<string>([root, ...edges.flatMap(([a, b]) => [a, b])]);
  return {
    root,
    issues: Object.fromEntries([...keys].map((k) => [k, ref(k, issues[k])])),
    edges: edges.map(([from, to, relation = 'blocks']) => ({ from, to, relation, phrase: relation })),
    truncated: false,
  };
}

export function context(over: Partial<ChangeContext> = {}): ChangeContext {
  const issue = over.issue ?? snapshot();
  return {
    issue,
    links: [],
    children: [],
    dependencyGraph: { root: issue.key, issues: { [issue.key]: issue }, edges: [], truncated: false },
    linkedPages: [],
    adrPages: [],
    postmortemPages: [],
    incidents: [],
    freezeWindows: [],
    adrRules: [],
    waivers: [],
    preflight: { checked: false, callCount: 0 },
    teamworkGraph: { state: 'skipped', detail: 'not in test', teams: [], goals: [], relatedWorkItems: [], adrContributors: [] },
    sources: [{ source: 'Jira issue', product: 'jira', state: 'ok', detail: 'ok', latencyMs: 1 }],
    collectedAt: NOW,
    siteUrl: SITE,
    ...over,
  };
}

export const ACID_ADR = `<p><strong>Status:</strong> Accepted</p>
<h2>Context</h2><p>Eventual consistency caused drift before. Teams must not repeat that.</p>
<h2>Decision</h2><ul>
<li>All ledger postings MUST be committed synchronously in a single ACID transaction.</li>
<li>Ledger writes MUST NOT rely on eventual consistency.</li>
</ul>`;

export const RETRY_POSTMORTEM = `<h2>Summary</h2><p>An async settlement worker retried failed postings in a tight loop.</p>
<h2>Root cause</h2><p>The worker retried immediately without idempotency keys, creating a retry storm that double-charged merchants.</p>
<h2>Action items</h2><ul><li>Add idempotency keys.</li><li>Use exponential backoff with jitter.</li></ul>`;
