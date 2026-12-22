/** Confluence Cloud adapter: CQL search (v1), pages/spaces/labels (v2 + v1 label endpoint). */
import type { AdfDoc } from '../domain/adf';
import { classifyPage } from '../domain/classify';
import { htmlSections, htmlToText, truncate } from '../domain/text';
import type { ConfluencePageRef } from '../domain/types';
import { HttpError, qs, requestJson, seg, type ProductHttp } from '../platform/http';

/* eslint-disable @typescript-eslint/no-explicit-any */
const MAX_BODY = 20_000;

export interface PageHit {
  id: string;
  title: string;
  url: string;
  lastModified?: string;
  excerpt?: string;
}

export function cqlString(v: string): string {
  return `"${v.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

export async function searchPages(http: ProductHttp, cql: string, siteUrl: string, limit = 15): Promise<PageHit[]> {
  const res = await requestJson<any>(http, `/wiki/rest/api/search${qs({ cql, limit })}`);
  return ((res?.results ?? []) as any[])
    .filter((r) => r.content?.id && (r.content?.type === 'page' || r.content?.type === 'blogpost'))
    .map((r) => ({
      id: String(r.content.id),
      title: r.content.title ?? r.title ?? 'Untitled',
      url: r.url ? `${siteUrl}/wiki${r.url}` : `${siteUrl}/wiki/pages/viewpage.action?pageId=${r.content.id}`,
      lastModified: r.lastModified,
      excerpt: r.excerpt,
    }));
}

const spaceKeyCache = new Map<string, string>();

async function spaceKeyFor(http: ProductHttp, spaceId: string | undefined): Promise<string | undefined> {
  if (!spaceId) return undefined;
  if (spaceKeyCache.has(spaceId)) return spaceKeyCache.get(spaceId);
  try {
    const s = await requestJson<any>(http, `/wiki/api/v2/spaces/${seg(spaceId)}`);
    if (s?.key) spaceKeyCache.set(spaceId, s.key);
    return s?.key;
  } catch {
    return undefined;
  }
}

export interface RawPage {
  id: string;
  title: string;
  spaceId?: string;
  version: number;
  storage: string;
  labels: string[];
  webui?: string;
  lastModified?: string;
}

export async function getRawPage(http: ProductHttp, id: string): Promise<RawPage> {
  const p = await requestJson<any>(http, `/wiki/api/v2/pages/${seg(id)}${qs({ 'body-format': 'storage', 'include-labels': true })}`);
  return {
    id: String(p.id),
    title: p.title ?? 'Untitled',
    spaceId: p.spaceId ? String(p.spaceId) : undefined,
    version: Number(p.version?.number ?? 1),
    storage: p.body?.storage?.value ?? '',
    labels: ((p.labels?.results ?? []) as any[]).map((l) => String(l.name).toLowerCase()).sort(),
    webui: p._links?.webui,
    lastModified: p.version?.createdAt,
  };
}

export async function getPage(http: ProductHttp, id: string, siteUrl: string, via: ConfluencePageRef['discoveredVia']): Promise<ConfluencePageRef> {
  const raw = await getRawPage(http, id);
  return toPageRef(raw, siteUrl, via, await spaceKeyFor(http, raw.spaceId));
}

export function toPageRef(raw: RawPage, siteUrl: string, via: ConfluencePageRef['discoveredVia'], spaceKey?: string): ConfluencePageRef {
  const sections = htmlSections(raw.storage).map((s) => ({ heading: s.heading, text: truncate(s.text, 4000) }));
  return {
    id: raw.id,
    title: raw.title,
    url: raw.webui ? `${siteUrl}/wiki${raw.webui}` : `${siteUrl}/wiki/pages/viewpage.action?pageId=${raw.id}`,
    spaceKey,
    labels: raw.labels,
    body: truncate(htmlToText(raw.storage), MAX_BODY),
    sections,
    lastModified: raw.lastModified,
    kind: classifyPage(raw.title, raw.labels),
    discoveredVia: via,
  };
}

export interface SpaceRef {
  id: string;
  key: string;
  name: string;
  type?: string;
}

export async function listSpaces(http: ProductHttp, limit = 25): Promise<SpaceRef[]> {
  const res = await requestJson<any>(http, `/wiki/api/v2/spaces${qs({ limit, status: 'current' })}`);
  return ((res?.results ?? []) as any[]).map((s) => ({ id: String(s.id), key: s.key, name: s.name, type: s.type }));
}

export async function getSpaceByKey(http: ProductHttp, key: string): Promise<SpaceRef | undefined> {
  const res = await requestJson<any>(http, `/wiki/api/v2/spaces${qs({ keys: key, limit: 1 })}`);
  const s = (res?.results ?? [])[0];
  return s ? { id: String(s.id), key: s.key, name: s.name, type: s.type } : undefined;
}

export async function createSpace(http: ProductHttp, key: string, name: string, description: string): Promise<SpaceRef> {
  try {
    const s = await requestJson<any>(http, '/wiki/api/v2/spaces', { method: 'POST', body: { key, name, description: { value: description, representation: 'plain' } } });
    return { id: String(s.id), key: s.key, name: s.name };
  } catch (err) {
    // Older sites only expose the v1 create-space endpoint.
    if (err instanceof HttpError && (err.status === 404 || err.status === 405)) {
      const s = await requestJson<any>(http, '/wiki/rest/api/space', { method: 'POST', body: { key, name, description: { plain: { value: description, representation: 'plain' } } } });
      return { id: String(s.id), key: s.key, name: s.name };
    }
    throw err;
  }
}

export interface CreatedPage {
  id: string;
  url: string;
  version: number;
}

function pageUrl(p: any, siteUrl: string): string {
  return p?._links?.webui ? `${siteUrl}/wiki${p._links.webui}` : `${siteUrl}/wiki/pages/viewpage.action?pageId=${p.id}`;
}

export async function createPage(
  http: ProductHttp,
  siteUrl: string,
  input: { spaceId: string; title: string; adf?: AdfDoc; storage?: string; parentId?: string },
): Promise<CreatedPage> {
  const body = input.adf ? { representation: 'atlas_doc_format', value: JSON.stringify(input.adf) } : { representation: 'storage', value: input.storage ?? '' };
  const p = await requestJson<any>(http, '/wiki/api/v2/pages', {
    method: 'POST',
    body: { spaceId: input.spaceId, status: 'current', title: input.title, parentId: input.parentId, body },
  });
  return { id: String(p.id), url: pageUrl(p, siteUrl), version: Number(p.version?.number ?? 1) };
}

export async function updatePage(
  http: ProductHttp,
  siteUrl: string,
  input: { id: string; title: string; adf: AdfDoc; nextVersion: number; message: string },
): Promise<CreatedPage> {
  const p = await requestJson<any>(http, `/wiki/api/v2/pages/${seg(input.id)}`, {
    method: 'PUT',
    body: {
      id: input.id,
      status: 'current',
      title: input.title,
      body: { representation: 'atlas_doc_format', value: JSON.stringify(input.adf) },
      version: { number: input.nextVersion, message: input.message },
    },
  });
  return { id: String(p.id), url: pageUrl(p, siteUrl), version: Number(p.version?.number ?? input.nextVersion) };
}

export async function addLabels(http: ProductHttp, pageId: string, labels: string[]): Promise<void> {
  await requestJson(http, `/wiki/rest/api/content/${seg(pageId)}/label`, { method: 'POST', body: labels.map((name) => ({ prefix: 'global', name })) });
}

export async function deletePage(http: ProductHttp, pageId: string): Promise<void> {
  await requestJson(http, `/wiki/api/v2/pages/${seg(pageId)}`, { method: 'DELETE' });
}

export async function findPageByTitle(http: ProductHttp, spaceId: string, title: string): Promise<{ id: string; version: number } | undefined> {
  const res = await requestJson<any>(http, `/wiki/api/v2/pages${qs({ 'space-id': spaceId, title, limit: 1 })}`);
  const p = (res?.results ?? [])[0];
  return p ? { id: String(p.id), version: Number(p.version?.number ?? 1) } : undefined;
}
