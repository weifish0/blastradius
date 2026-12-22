/** Go/No-Go brief publisher: creates or updates a Confluence page and links it back to the Jira issue. */
import { createPage, findPageByTitle, getRawPage, getSpaceByKey, listSpaces, updatePage, addLabels } from '../adapters/confluence';
import { createRemoteLink } from '../adapters/jira';
import { briefTitle, buildBriefAdf } from '../domain/brief';
import type { Actor } from '../domain/types';
import { describeError, HttpError } from '../platform/http';
import { assessIssue } from './assessmentService';
import { resolveSiteUrl, SETTINGS, type Deps } from './deps';

export interface BriefResult {
  pageId: string;
  url: string;
  created: boolean;
  version: number;
  score: number;
  verdict: string;
  linkedToIssue: boolean;
  warnings: string[];
}

async function pickSpace(deps: Deps): Promise<{ id: string; key: string }> {
  const preferred = (await deps.store.getSetting<string>(SETTINGS.briefSpace)) ?? (await deps.store.getSetting<{ spaceKey?: string }>(SETTINGS.demoState))?.spaceKey;
  if (preferred) {
    const s = await getSpaceByKey(deps.confluence, preferred).catch(() => undefined);
    if (s) return s;
  }
  const spaces = await listSpaces(deps.confluence, 25);
  const space = spaces.find((s) => s.type === 'global') ?? spaces[0];
  if (!space) throw new Error('No Confluence space is available. Create a space (or run the Judge Demo seeder) and try again.');
  return space;
}

export async function publishBrief(deps: Deps, actor: Actor, issueKey: string): Promise<BriefResult> {
  const siteUrl = await resolveSiteUrl(deps);
  const { assessment } = await assessIssue(deps, issueKey, { trigger: actor.channel === 'ui' ? 'manual' : 'rovo' });
  const [waivers, audit] = await Promise.all([deps.store.listWaivers({ issueKey, limit: 20 }), deps.store.listAudit({ issueKey, limit: 20 })]);
  const adf = buildBriefAdf(assessment, { waivers, audit, generatedBy: actor.displayName ?? (actor.channel === 'ui' ? 'a Jira user' : actor.agentName ?? 'an agent'), generatedAt: deps.now() });
  const title = briefTitle(assessment);
  const warnings: string[] = [];

  let page: { id: string; url: string; version: number } | undefined;
  let created = false;
  const existing = await deps.store.getBrief(issueKey);
  if (existing) {
    try {
      const raw = await getRawPage(deps.confluence, existing.pageId);
      page = await updatePage(deps.confluence, siteUrl, { id: existing.pageId, title, adf, nextVersion: raw.version + 1, message: `BlastRadius refresh: ${assessment.score}/100 ${assessment.verdict}` });
    } catch (err) {
      if (!(err instanceof HttpError && err.status === 404)) throw err;
      warnings.push('Previous brief page was deleted — creating a new one.');
    }
  }
  if (!page) {
    const space = await pickSpace(deps);
    const sameTitle = await findPageByTitle(deps.confluence, space.id, title).catch(() => undefined);
    if (sameTitle) {
      page = await updatePage(deps.confluence, siteUrl, { id: sameTitle.id, title, adf, nextVersion: sameTitle.version + 1, message: 'BlastRadius refresh' });
    } else {
      page = await createPage(deps.confluence, siteUrl, { spaceId: space.id, title, adf });
      created = true;
      try {
        await addLabels(deps.confluence, page.id, ['blastradius-brief', 'go-no-go', ...(assessment.issueKey ? [assessment.issueKey.toLowerCase()] : [])]);
      } catch (err) {
        warnings.push(`Labels not added: ${describeError(err)}`);
      }
    }
  }
  await deps.store.saveBrief({ issueKey, pageId: page.id, url: page.url, version: page.version, updatedAt: deps.now() });

  let linkedToIssue = false;
  try {
    await createRemoteLink(deps.jira, issueKey, { url: page.url, title: `Go/No-Go Brief (BlastRadius)`, globalId: `blastradius-brief-${page.id}`, summary: `${assessment.score}/100 · ${assessment.verdict}` });
    linkedToIssue = true;
  } catch (err) {
    warnings.push(`Could not link brief to ${issueKey}: ${describeError(err)}`);
  }
  return { pageId: page.id, url: page.url, created, version: page.version, score: assessment.score, verdict: assessment.verdict, linkedToIssue, warnings };
}
