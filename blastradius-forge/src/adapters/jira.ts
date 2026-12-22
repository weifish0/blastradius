/** Jira Cloud REST v3 adapter (issues, links, JQL search, remote links, writes used by the seeder). */
import { adfToText, type AdfDoc } from '../domain/adf';
import type { IssueLinkRef, IssueRef, IssueSnapshot, PersonRef, VersionRef } from '../domain/types';
import { qs, requestJson, seg, type ProductHttp } from '../platform/http';

export const ISSUE_FIELDS = ['summary', 'status', 'priority', 'issuetype', 'labels', 'components', 'assignee'];
const SNAPSHOT_FIELDS = [...ISSUE_FIELDS, 'description', 'fixVersions', 'issuelinks', 'parent', 'subtasks', 'reporter', 'project', 'created', 'updated', 'duedate'];

/* eslint-disable @typescript-eslint/no-explicit-any */
type RawIssue = { id: string; key: string; fields: Record<string, any> };

const person = (u: any): PersonRef | undefined => (u?.accountId ? { accountId: u.accountId, displayName: u.displayName ?? 'Unknown user' } : undefined);

export function statusCategory(raw: any): IssueRef['statusCategory'] {
  const k = raw?.statusCategory?.key;
  return k === 'new' || k === 'indeterminate' || k === 'done' ? k : 'unknown';
}

export function toIssueRef(raw: RawIssue, siteUrl: string): IssueRef {
  const f = raw.fields ?? {};
  return {
    key: raw.key,
    id: String(raw.id),
    summary: f.summary ?? '(no summary)',
    status: f.status?.name ?? 'Unknown',
    statusCategory: statusCategory(f.status),
    priority: f.priority?.name,
    issueType: f.issuetype?.name ?? 'Task',
    labels: Array.isArray(f.labels) ? [...f.labels].sort() : [],
    components: Array.isArray(f.components) ? f.components.map((c: any) => c.name).sort() : [],
    assignee: person(f.assignee),
    url: `${siteUrl}/browse/${raw.key}`,
  };
}

function linkedIssueRef(raw: any, siteUrl: string): IssueRef {
  return toIssueRef({ id: raw.id, key: raw.key, fields: raw.fields ?? {} }, siteUrl);
}

export function toLinks(raw: RawIssue, siteUrl: string): IssueLinkRef[] {
  const links: IssueLinkRef[] = [];
  for (const l of (raw.fields.issuelinks ?? []) as any[]) {
    const type = l.type?.name ?? 'Relates';
    if (l.outwardIssue) links.push({ type, phrase: l.type?.outward ?? 'relates to', direction: 'outward', issue: linkedIssueRef(l.outwardIssue, siteUrl) });
    if (l.inwardIssue) links.push({ type, phrase: l.type?.inward ?? 'relates to', direction: 'inward', issue: linkedIssueRef(l.inwardIssue, siteUrl) });
  }
  return links.sort((a, b) => a.issue.key.localeCompare(b.issue.key) || a.phrase.localeCompare(b.phrase));
}

export function toSnapshot(raw: RawIssue, siteUrl: string): IssueSnapshot {
  const f = raw.fields;
  const ref = toIssueRef(raw, siteUrl);
  const fixVersions: VersionRef[] = (f.fixVersions ?? []).map((v: any) => ({ id: String(v.id), name: v.name, released: Boolean(v.released), releaseDate: v.releaseDate }));
  return {
    ...ref,
    description: adfToText(f.description).trim(),
    projectKey: f.project?.key ?? raw.key.split('-')[0] ?? '',
    projectName: f.project?.name,
    reporter: person(f.reporter),
    fixVersions,
    parent: f.parent ? linkedIssueRef(f.parent, siteUrl) : undefined,
    created: f.created,
    updated: f.updated,
    dueDate: f.duedate ?? undefined,
  };
}

export interface FetchedIssue {
  snapshot: IssueSnapshot;
  links: IssueLinkRef[];
  subtasks: IssueRef[];
}

export async function getIssue(http: ProductHttp, key: string, siteUrl: string): Promise<FetchedIssue> {
  const raw = await requestJson<RawIssue>(http, `/rest/api/3/issue/${seg(key)}${qs({ fields: SNAPSHOT_FIELDS.join(',') })}`);
  return {
    snapshot: toSnapshot(raw, siteUrl),
    links: toLinks(raw, siteUrl),
    subtasks: ((raw.fields.subtasks ?? []) as any[]).map((s) => linkedIssueRef(s, siteUrl)),
  };
}

export async function getIssueLinksOnly(http: ProductHttp, key: string, siteUrl: string): Promise<{ ref: IssueRef; links: IssueLinkRef[] }> {
  const raw = await requestJson<RawIssue>(http, `/rest/api/3/issue/${seg(key)}${qs({ fields: [...ISSUE_FIELDS, 'issuelinks'].join(',') })}`);
  return { ref: toIssueRef(raw, siteUrl), links: toLinks(raw, siteUrl) };
}

/** Enhanced JQL search (POST /rest/api/3/search/jql — the classic /search endpoint is retired). */
export async function searchIssues(http: ProductHttp, jql: string, siteUrl: string, maxResults = 50, fields: string[] = ISSUE_FIELDS): Promise<IssueRef[]> {
  const res = await requestJson<{ issues?: RawIssue[] }>(http, '/rest/api/3/search/jql', { method: 'POST', body: { jql, fields, maxResults } });
  return (res.issues ?? []).map((i) => toIssueRef(i, siteUrl));
}

export async function searchRaw(http: ProductHttp, jql: string, fields: string[], maxResults = 50): Promise<RawIssue[]> {
  const res = await requestJson<{ issues?: RawIssue[] }>(http, '/rest/api/3/search/jql', { method: 'POST', body: { jql, fields, maxResults } });
  return res.issues ?? [];
}

export interface RemoteLink {
  id: number;
  url: string;
  title: string;
  confluencePageId?: string;
}

export async function getRemoteLinks(http: ProductHttp, key: string): Promise<RemoteLink[]> {
  const raw = await requestJson<any[]>(http, `/rest/api/3/issue/${seg(key)}/remotelink`);
  return (raw ?? []).map((r) => {
    const url: string = r.object?.url ?? '';
    const globalId: string = r.globalId ?? '';
    const pageId = globalId.match(/pageId=(\d+)/)?.[1] ?? url.match(/\/pages\/(\d+)/)?.[1] ?? url.match(/[?&]pageId=(\d+)/)?.[1];
    return { id: r.id, url, title: r.object?.title ?? url, confluencePageId: pageId };
  });
}

export async function createRemoteLink(http: ProductHttp, key: string, link: { url: string; title: string; globalId: string; summary?: string }): Promise<void> {
  await requestJson(http, `/rest/api/3/issue/${seg(key)}/remotelink`, {
    method: 'POST',
    body: { globalId: link.globalId, object: { url: link.url, title: link.title, summary: link.summary, icon: { url16x16: 'https://wac-cdn.atlassian.com/assets/img/favicons/confluence/favicon.png', title: 'Confluence' } } },
  });
}

export async function getSiteUrl(http: ProductHttp): Promise<string> {
  const info = await requestJson<{ baseUrl?: string }>(http, '/rest/api/3/serverInfo');
  return (info.baseUrl ?? '').replace(/\/$/, '');
}

export async function listIssueTypeNames(http: ProductHttp): Promise<string[]> {
  const types = await requestJson<{ name: string }[]>(http, '/rest/api/3/issuetype');
  return [...new Set((types ?? []).map((t) => t.name))].sort();
}

export async function addComment(http: ProductHttp, key: string, body: AdfDoc): Promise<void> {
  await requestJson(http, `/rest/api/3/issue/${seg(key)}/comment`, { method: 'POST', body: { body } });
}

export async function getMyself(http: ProductHttp): Promise<PersonRef & { timeZone?: string }> {
  const me = await requestJson<any>(http, '/rest/api/3/myself');
  return { accountId: me.accountId, displayName: me.displayName ?? 'You', timeZone: me.timeZone };
}

export interface ProjectInfo {
  id: string;
  key: string;
  name: string;
  style: 'classic' | 'next-gen' | string;
}

export async function getProject(http: ProductHttp, key: string): Promise<ProjectInfo> {
  const p = await requestJson<any>(http, `/rest/api/3/project/${seg(key)}`);
  return { id: String(p.id), key: p.key, name: p.name, style: p.style ?? 'classic' };
}

export interface CreatableType {
  id: string;
  name: string;
  subtask: boolean;
  hierarchyLevel?: number;
}

export async function getCreatableIssueTypes(http: ProductHttp, projectKey: string): Promise<CreatableType[]> {
  const res = await requestJson<any>(http, `/rest/api/3/issue/createmeta/${seg(projectKey)}/issuetypes${qs({ maxResults: 50 })}`);
  const list = (res.issueTypes ?? res.values ?? []) as any[];
  return list.map((t) => ({ id: String(t.id), name: t.name, subtask: Boolean(t.subtask), hierarchyLevel: t.hierarchyLevel }));
}

export async function createIssue(http: ProductHttp, fields: Record<string, unknown>): Promise<{ id: string; key: string }> {
  return requestJson<{ id: string; key: string }>(http, '/rest/api/3/issue', { method: 'POST', body: { fields } });
}

/**
 * Create "<fromKey> <outward phrase> <toKey>", e.g. linkIssues(http, 'Blocks', 'PAY-1', 'PAY-2') → "PAY-1 blocks PAY-2".
 * Jira's REST naming is inverted: the `inwardIssue` is the one that shows the *outward* phrase.
 */
export async function linkIssues(http: ProductHttp, typeName: string, fromKey: string, toKey: string): Promise<void> {
  await requestJson(http, '/rest/api/3/issueLink', { method: 'POST', body: { type: { name: typeName }, inwardIssue: { key: fromKey }, outwardIssue: { key: toKey } } });
}

export async function getLinkTypeNames(http: ProductHttp): Promise<string[]> {
  const res = await requestJson<{ issueLinkTypes?: { name: string }[] }>(http, '/rest/api/3/issueLinkType');
  return (res.issueLinkTypes ?? []).map((t) => t.name);
}

export async function deleteIssue(http: ProductHttp, key: string): Promise<void> {
  await requestJson(http, `/rest/api/3/issue/${seg(key)}${qs({ deleteSubtasks: 'true' })}`, { method: 'DELETE' });
}

export async function createVersion(http: ProductHttp, projectId: string, name: string, releaseDate: string, description: string): Promise<VersionRef> {
  const v = await requestJson<any>(http, '/rest/api/3/version', { method: 'POST', body: { projectId: Number(projectId), name, releaseDate, description, released: false } });
  return { id: String(v.id), name: v.name, released: false, releaseDate: v.releaseDate };
}

export async function findVersion(http: ProductHttp, projectKey: string, name: string): Promise<VersionRef | undefined> {
  const versions = await requestJson<any[]>(http, `/rest/api/3/project/${seg(projectKey)}/versions`);
  const v = (versions ?? []).find((x) => x.name === name);
  return v ? { id: String(v.id), name: v.name, released: Boolean(v.released), releaseDate: v.releaseDate } : undefined;
}

export async function deleteVersion(http: ProductHttp, id: string): Promise<void> {
  await requestJson(http, `/rest/api/3/version/${seg(id)}`, { method: 'DELETE' });
}

/** JQL string literal escaping. */
export function jqlString(v: string): string {
  return `"${v.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

/** Jira issue keys look like ABC-123. */
export const ISSUE_KEY_RE = /^[A-Z][A-Z0-9_]{0,19}-\d{1,9}$/;

export function assertIssueKey(key: unknown): string {
  const k = typeof key === 'string' ? key.trim().toUpperCase() : '';
  if (!ISSUE_KEY_RE.test(k)) throw new Error(`“${String(key).slice(0, 40)}” is not a valid Jira issue key (expected e.g. PAY-142).`);
  return k;
}
