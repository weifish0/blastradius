import type { DocKind } from './types';

const ADR_TITLE = /\b(adr|architecture decision( record)?)[\s\-:#]*\d*/i;
const PM_TITLE = /\b(post-?mortem|incident review|post[- ]incident|pir\b|retro(spective)? of incident)/i;
const RUNBOOK_TITLE = /\b(runbook|playbook|rollback plan|on-?call guide)\b/i;
const BRIEF_TITLE = /\bgo\s*\/\s*no-?go\b/i;

export function classifyPage(title: string, labels: string[]): DocKind {
  const l = labels.map((x) => x.toLowerCase());
  if (BRIEF_TITLE.test(title) || l.includes('blastradius-brief')) return 'brief';
  if (l.some((x) => ['adr', 'architecture-decision', 'architecture-decision-record', 'decision-record'].includes(x)) || ADR_TITLE.test(title)) return 'adr';
  if (l.some((x) => ['postmortem', 'post-mortem', 'incident-review', 'pir'].includes(x)) || PM_TITLE.test(title)) return 'postmortem';
  if (l.some((x) => ['runbook', 'playbook'].includes(x)) || RUNBOOK_TITLE.test(title)) return 'runbook';
  return 'other';
}

export type AdrStatus = 'accepted' | 'proposed' | 'superseded' | 'deprecated' | 'rejected' | 'unknown';

export function adrStatus(body: string, labels: string[]): AdrStatus {
  const l = labels.map((x) => x.toLowerCase());
  for (const s of ['superseded', 'deprecated', 'rejected'] as const) if (l.includes(s)) return s;
  const m = body.match(/\bstatus\s*[:|\-–]\s*\|?\s*(accepted|approved|active|proposed|draft|superseded|deprecated|rejected)/i);
  if (!m) return 'unknown';
  const v = (m[1] ?? '').toLowerCase();
  if (v === 'approved' || v === 'active' || v === 'accepted') return 'accepted';
  if (v === 'draft' || v === 'proposed') return 'proposed';
  return v as AdrStatus;
}

const PRIORITY_RANK: Record<string, number> = {
  highest: 1, blocker: 1, critical: 1, p0: 1, p1: 1, sev1: 1, 'sev-1': 1,
  high: 2, major: 2, p2: 2, sev2: 2, 'sev-2': 2,
  medium: 3, p3: 3, sev3: 3,
  low: 4, minor: 4, p4: 4,
  lowest: 5, trivial: 5, p5: 5,
};

/** 1 = P1/Highest … 5 = Lowest. Unknown priorities are treated as medium. */
export function priorityRank(priority: string | undefined): number {
  if (!priority) return 3;
  const p = priority.toLowerCase().trim();
  if (PRIORITY_RANK[p] !== undefined) return PRIORITY_RANK[p]!;
  const token = p.split(/[\s\-–:()]+/).find((t) => PRIORITY_RANK[t] !== undefined);
  return token ? PRIORITY_RANK[token]! : 3;
}
