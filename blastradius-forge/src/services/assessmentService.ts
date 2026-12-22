import { assess } from '../domain/scoring';
import type { Assessment, AssessmentTrigger, ChangeContext } from '../domain/types';
import { describeError } from '../platform/http';
import { collectContext } from './contextCollector';
import { SETTINGS, type Deps, type TwgPublishResult } from './deps';

export interface AssessResult {
  assessment: Assessment;
  context: ChangeContext;
  twg?: TwgPublishResult;
  cached: boolean;
}

export const DEMO_LABEL = 'blastradius-demo';

export async function assessIssue(
  deps: Deps,
  issueKey: string,
  opts: { trigger: AssessmentTrigger; proposedChange?: string; persist?: boolean } = { trigger: 'manual' },
): Promise<AssessResult> {
  const context = await collectContext(deps, issueKey, { proposedChange: opts.proposedChange });
  const assessment = assess(context, { now: deps.now(), trigger: opts.trigger });
  let twg: TwgPublishResult | undefined;
  // Agent "what-if" checks with a proposed change are not persisted as the issue's official score.
  const persist = opts.persist ?? !opts.proposedChange;
  if (persist) {
    await deps.store.saveAssessment(assessment, context.issue.labels.includes(DEMO_LABEL));
    if (deps.twg) {
      try {
        twg = await deps.twg.publish(assessment);
      } catch (err) {
        twg = { state: 'error', detail: describeError(err) };
      }
      await deps.store.setSetting(SETTINGS.twgLastPublish, { ...twg, issueKey, at: deps.now() });
    }
  }
  return { assessment, context, twg, cached: false };
}

/** Serve a cached assessment when it is fresh and not invalidated by a trigger. */
export async function getOrAssess(deps: Deps, issueKey: string, maxAgeMs: number, trigger: AssessmentTrigger): Promise<{ assessment: Assessment; cached: boolean }> {
  const latest = await deps.store.latestAssessment(issueKey);
  if (latest && deps.now() - latest.assessedAt < maxAgeMs && !(await deps.store.isStale(issueKey))) {
    return { assessment: latest, cached: true };
  }
  const r = await assessIssue(deps, issueKey, { trigger });
  return { assessment: r.assessment, cached: false };
}

/** Strip heavy fields for transports with tight size budgets (Rovo actions ≈ 1 MB in practice). */
export function compactAssessment(a: Assessment) {
  return {
    issueKey: a.issueKey,
    summary: a.issueSummary,
    score: a.score,
    verdict: a.verdict,
    verdictReason: a.verdictReason,
    pillars: a.pillars.map((p) => ({ id: p.id, label: p.label, score: p.score, weight: p.weight, summary: p.summary })),
    blockers: a.blockers.map((e) => ({ id: e.id, title: e.title, detail: e.detail, citation: e.citation, url: e.url })),
    risks: a.evidence
      .filter((e) => !e.blocking && e.severity !== 'info')
      .slice(0, 8)
      .map((e) => ({ id: e.id, severity: e.severity, title: e.title, detail: e.detail, citation: e.citation, snippet: e.snippet, url: e.url, waived: Boolean(e.waived) })),
    blastRadius: a.graph.stats,
    sources: a.sources.map((s) => ({ source: s.source, state: s.state, detail: s.detail })),
    fingerprint: a.fingerprint,
    assessedAt: new Date(a.assessedAt).toISOString(),
    issueUrl: a.issueUrl,
  };
}
