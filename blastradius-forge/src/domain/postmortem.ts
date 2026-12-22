/**
 * Historical postmortem risk matcher.
 *
 * Combines (a) TF-IDF similarity between the change and each postmortem, (b) shared service tags and
 * (c) recurring failure modes: failure modes named in the postmortem that the change's concepts are
 * historically prone to (e.g. "async retries" → "retry storm").
 */
import { CONCEPT_BY_ID, detectConcepts, detectFailureModes, FAILURE_MODES } from './lexicon';
import { normalize, round, sentences, tfidfSimilarities, truncate } from './text';
import type { ConfluencePageRef, Evidence, Severity } from './types';

export interface PostmortemMatch {
  page: ConfluencePageRef;
  similarity: number;
  sharedServices: string[];
  recurringModes: { id: string; label: string }[];
  /** Failure modes from this postmortem that the change explicitly mitigates (it implements a follow-up). */
  remediatedModes: { id: string; label: string }[];
  risk: number;
  rootCause?: string;
  actionItems: string[];
}

const PM_DEDUCTION: Record<Severity, number> = { critical: 45, high: 35, medium: 18, low: 6, info: 0 };
const DAY = 86_400_000;

/** Failure modes the change explicitly mitigates (e.g. "exponential backoff" → retry storm). */
export function mitigatedFailureModes(changeText: string): string[] {
  const modes = new Set<string>();
  for (const hit of detectConcepts(changeText)) for (const m of CONCEPT_BY_ID.get(hit.conceptId)?.mitigates ?? []) modes.add(m);
  return [...modes].sort();
}

/** Failure modes the change is prone to, minus those it explicitly mitigates (e.g. backoff → no retry storm). */
export function changeFailureModes(changeText: string): string[] {
  const modes = new Set<string>();
  const hits = detectConcepts(changeText);
  for (const hit of hits) for (const m of CONCEPT_BY_ID.get(hit.conceptId)?.failureModes ?? []) modes.add(m);
  for (const m of detectFailureModes(changeText)) modes.add(m.id);
  for (const hit of hits) for (const m of CONCEPT_BY_ID.get(hit.conceptId)?.mitigates ?? []) modes.delete(m);
  return [...modes].sort();
}

function sectionText(page: ConfluencePageRef, re: RegExp): string | undefined {
  return page.sections?.find((s) => re.test(s.heading))?.text;
}

export function matchPostmortems(
  change: { text: string; services: string[] },
  pages: ConfluencePageRef[],
  now: number,
): PostmortemMatch[] {
  if (pages.length === 0) return [];
  const sims = tfidfSimilarities(change.text, pages.map((p) => `${p.title}\n${p.body}`));
  const risky = new Set(changeFailureModes(change.text));
  const mitigated = new Set(mitigatedFailureModes(change.text));
  return pages
    .map((page, idx) => {
      const text = `${page.title}\n${page.body}`;
      const haystack = normalize(`${text} ${page.labels.join(' ')}`);
      const sharedServices = change.services.filter((s) => s.length > 2 && (haystack.includes(s) || haystack.includes(s.replace(/-/g, ' '))));
      const pmModes = detectFailureModes(text);
      const recurringModes = pmModes.filter((m) => risky.has(m.id)).map((m) => ({ id: m.id, label: m.label }));
      const remediatedModes = pmModes.filter((m) => mitigated.has(m.id) && !risky.has(m.id)).map((m) => ({ id: m.id, label: m.label }));
      const similarity = sims[idx] ?? 0;
      const ageDays = page.lastModified ? (now - Date.parse(page.lastModified)) / DAY : 365;
      const recency = Number.isFinite(ageDays) && ageDays <= 180 ? 1 : 0.75;
      const risk = round(
        (Math.min(similarity / 0.35, 1) * 0.45 + (recurringModes.length ? 0.35 : 0) + (sharedServices.length ? 0.2 : 0)) * recency,
        3,
      );
      const rcText = sectionText(page, /root cause|what happened|contributing|cause/i) ?? page.body;
      const modePhrases = pmModes.flatMap((m) => FAILURE_MODES[m.id]?.phrases ?? []);
      const rootCause =
        sentences(rcText).find((s) => modePhrases.some((p) => normalize(s).includes(p))) ?? sentences(rcText)[0];
      const actionText = sectionText(page, /action items|follow[- ]?ups?|lessons|prevent/i);
      const actionItems = actionText ? sentences(actionText).slice(0, 4).map((s) => truncate(s, 160)) : [];
      return { page, similarity, sharedServices, recurringModes, remediatedModes, risk, rootCause: rootCause ? truncate(rootCause, 260) : undefined, actionItems };
    })
    .sort((a, b) => b.risk - a.risk || a.page.title.localeCompare(b.page.title));
}

export function postmortemEvidence(matches: PostmortemMatch[]): Evidence[] {
  const evidence: Evidence[] = [];
  for (const m of matches) {
    if (!m.recurringModes.length && m.remediatedModes.length) {
      // The change implements this postmortem's lessons — credit it instead of penalising the overlap.
      const modes = m.remediatedModes.map((r) => r.label.toLowerCase()).join(', ');
      evidence.push({
        id: `pm-remediates:${m.page.id}`,
        pillar: 'postmortems',
        severity: 'info',
        title: `Implements lessons from ${m.page.title}`,
        detail: `The change explicitly mitigates ${modes}, the failure mode documented in this postmortem.${m.actionItems.length ? ` Follow-ups: ${m.actionItems.slice(0, 2).join(' · ')}` : ''}`,
        snippet: m.rootCause,
        citation: `${m.page.title} › Action items`,
        source: 'confluence',
        url: m.page.url,
        nodeId: `page:${m.page.id}`,
        blocking: false,
        deduction: 0,
      });
      if (evidence.length >= 4) break;
      continue;
    }
    let severity: Severity | undefined;
    if (m.recurringModes.length && m.risk >= 0.5) severity = 'high';
    else if (m.recurringModes.length || m.risk >= 0.35) severity = 'medium';
    else if (m.similarity >= 0.15 || m.sharedServices.length) severity = 'low';
    if (!severity) continue;
    const modes = m.recurringModes.map((r) => r.label).join(', ');
    evidence.push({
      id: `pm:${m.page.id}`,
      pillar: 'postmortems',
      severity,
      title: modes ? `Recurring failure mode: ${modes}` : `Related postmortem: ${m.page.title}`,
      detail: [
        modes ? `${m.page.title} documents ${modes.toLowerCase()} — the proposed change re-introduces the conditions that caused it.` : `${m.page.title} covers the same area (similarity ${m.similarity.toFixed(2)}).`,
        m.sharedServices.length ? `Shared service: ${m.sharedServices.join(', ')}.` : '',
        m.actionItems.length ? `Verify these follow-ups are done: ${m.actionItems.slice(0, 2).join(' · ')}` : '',
      ]
        .filter(Boolean)
        .join(' '),
      snippet: m.rootCause,
      citation: `${m.page.title} › Root cause`,
      source: 'confluence',
      url: m.page.url,
      nodeId: `page:${m.page.id}`,
      blocking: false,
      deduction: PM_DEDUCTION[severity],
    });
    if (evidence.length >= 4) break;
  }
  return evidence;
}
