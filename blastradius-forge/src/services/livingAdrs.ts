/**
 * Living ADRs: when a Confluence page changes, re-index it (ADR / postmortem constraints) and re-assess
 * every Jira issue whose last assessment cited it, so an edited decision takes effect without a manual re-scan.
 */
import { describeError } from '../platform/http';
import { indexPage } from './adrRegistry';
import { assessIssue } from './assessmentService';
import type { Deps } from './deps';

/** Pages this app writes itself (Confluence triggers have no `ignoreSelf`). */
export const SELF_AUTHORED_TITLE_PREFIX = 'Go/No-Go Brief';

export interface PageChangeResult {
  skipped?: 'self-authored' | 'not-relevant';
  kind?: 'adr' | 'postmortem';
  affected: string[];
  reassessed: { issueKey: string; score: number; verdict: string }[];
  failures: { issueKey: string; error: string }[];
}

export async function handleConfluencePageChange(deps: Deps, page: { id: string; title?: string }, opts: { maxReassess?: number } = {}): Promise<PageChangeResult> {
  if ((page.title ?? '').startsWith(SELF_AUTHORED_TITLE_PREFIX)) return { skipped: 'self-authored', affected: [], reassessed: [], failures: [] };
  const entry = await indexPage(deps, page.id);
  const affected = await deps.store.issuesCitingPage(page.id);
  if (!entry && !affected.length) return { skipped: 'not-relevant', affected: [], reassessed: [], failures: [] };
  await deps.store.markStale(affected);
  const result: PageChangeResult = { kind: entry?.kind, affected, reassessed: [], failures: [] };
  for (const issueKey of affected.slice(0, opts.maxReassess ?? 10)) {
    try {
      const { assessment } = await assessIssue(deps, issueKey, { trigger: 'confluence-event' });
      result.reassessed.push({ issueKey, score: assessment.score, verdict: assessment.verdict });
    } catch (err) {
      result.failures.push({ issueKey, error: describeError(err) });
    }
  }
  return result;
}
