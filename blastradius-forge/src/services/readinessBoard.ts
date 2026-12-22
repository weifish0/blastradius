import type { AssessmentHistoryPoint, IssueRef } from '../domain/types';
import type { AssessmentRow } from '../persistence/store';
import { describeError } from '../platform/http';
import { assessIssue } from './assessmentService';
import { listProjectIssues } from './contextCollector';
import type { Deps } from './deps';

export interface ReadinessBoard {
  projectKey: string;
  fixVersion?: string;
  rows: (AssessmentRow & { trend: number[] })[];
  unassessed: IssueRef[];
  totals: { blocked: number; caution: number; safe: number; avgScore: number | null };
}

export async function readinessForProject(deps: Deps, projectKey: string, fixVersion?: string): Promise<ReadinessBoard> {
  const [open, rows] = await Promise.all([listProjectIssues(deps, projectKey, fixVersion), deps.store.projectRows(projectKey, 200)]);
  const openKeys = new Set(open.map((i) => i.key));
  // Only open work in scope: shipped/closed issues drop off the readiness board automatically.
  const relevant = rows.filter((r) => openKeys.has(r.issueKey));
  const histories = await Promise.all(relevant.map((r) => deps.store.history(r.issueKey, 12)));
  const withTrend = relevant.map((r, i) => ({ ...r, trend: (histories[i] ?? []).map((h: AssessmentHistoryPoint) => h.score) }));
  const assessed = new Set(relevant.map((r) => r.issueKey));
  const unassessed = open.filter((i) => !assessed.has(i.key));
  const scores = withTrend.map((r) => r.score);
  return {
    projectKey,
    fixVersion,
    rows: withTrend,
    unassessed,
    totals: {
      blocked: withTrend.filter((r) => r.verdict === 'BLOCKED').length,
      caution: withTrend.filter((r) => r.verdict === 'SHIP_WITH_CAUTION').length,
      safe: withTrend.filter((r) => r.verdict === 'SAFE_TO_SHIP').length,
      avgScore: scores.length ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length) : null,
    },
  };
}

export const MAX_BATCH = 4;

/** Scan a small batch (UI drives larger scans chunk by chunk to stay inside the 25 s resolver budget). */
export async function batchScan(deps: Deps, issueKeys: string[]): Promise<{ results: { issueKey: string; score?: number; verdict?: string; error?: string }[] }> {
  const keys = [...new Set(issueKeys)].slice(0, MAX_BATCH);
  const settled = await Promise.allSettled(keys.map((k) => assessIssue(deps, k, { trigger: 'batch' })));
  return {
    results: settled.map((s, i) =>
      s.status === 'fulfilled' ? { issueKey: keys[i]!, score: s.value.assessment.score, verdict: s.value.assessment.verdict } : { issueKey: keys[i]!, error: describeError(s.reason) },
    ),
  };
}
