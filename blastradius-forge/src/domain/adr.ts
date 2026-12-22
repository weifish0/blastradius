/**
 * Living ADR conflict detector.
 *
 * Structured half: service tags / labels / explicit Jira→Confluence links decide whether an ADR is in scope.
 * Semantic half: RFC-2119 normative sentences are extracted from each ADR, mapped onto the concept lexicon,
 * and compared with the concepts the change proposes (including concepts that are *in tension*).
 */
import { adrStatus, type AdrStatus } from './classify';
import { CONCEPT_BY_ID, conceptLabel, conceptsConflict, detectConcepts } from './lexicon';
import { normativeForce, sentences, tfidfSimilarities, truncate, normalize, type NormativeForce } from './text';
import type { AdrRule, ConfluencePageRef, Evidence, Severity } from './types';

export interface AdrConstraint {
  id: string;
  pageId: string;
  pageTitle: string;
  pageUrl: string;
  section: string;
  sentence: string;
  force: NormativeForce;
  concepts: string[];
}

export interface ParsedAdr {
  page: ConfluencePageRef;
  status: AdrStatus;
  constraints: AdrConstraint[];
}

export interface ChangeDescriptor {
  text: string;
  services: string[];
  linkedPageIds: string[];
}

export interface AdrScopeMatch {
  adr: ParsedAdr;
  relevance: number;
  reasons: string[];
}

export function parseAdr(page: ConfluencePageRef): ParsedAdr {
  const sections = page.sections?.length ? page.sections : [{ heading: 'Body', text: page.body }];
  const constraints: AdrConstraint[] = [];
  let i = 0;
  for (const section of sections) {
    // Context / consequences sections describe the problem, not the rule — skip them for constraints.
    if (/^(context|background|consequences|alternatives|options considered|references|history)/i.test(section.heading)) continue;
    for (const sentence of sentences(section.text)) {
      const force = normativeForce(sentence);
      if (!force) continue;
      // Positive mandates only count strong signals: "MUST carry an idempotency key so a retried request…"
      // mandates idempotency, not retries.
      const positive = force === 'MUST' || force === 'SHOULD';
      const concepts = detectConcepts(sentence, [], { strongOnly: positive }).map((h) => h.conceptId);
      if (concepts.length === 0) continue;
      constraints.push({
        id: `${page.id}:c${i++}`,
        pageId: page.id,
        pageTitle: page.title,
        pageUrl: page.url,
        section: section.heading,
        sentence: truncate(sentence, 280),
        force,
        concepts,
      });
    }
  }
  return { page, status: adrStatus(page.body, page.labels), constraints };
}

/** Rank ADRs by how strongly they govern the change. */
export function scopeAdrs(change: ChangeDescriptor, adrs: ParsedAdr[]): AdrScopeMatch[] {
  if (adrs.length === 0) return [];
  const sims = tfidfSimilarities(change.text, adrs.map((a) => `${a.page.title}\n${a.page.body}`));
  return adrs
    .map((adr, idx) => {
      const reasons: string[] = [];
      let relevance = sims[idx] ?? 0;
      if (change.linkedPageIds.includes(adr.page.id)) {
        relevance += 0.6;
        reasons.push('linked from the Jira issue');
      }
      const haystack = normalize(`${adr.page.title} ${adr.page.labels.join(' ')} ${adr.page.body}`);
      const sharedServices = change.services.filter((s) => s.length > 2 && (haystack.includes(s) || haystack.includes(s.replace(/-/g, ' '))));
      if (sharedServices.length) {
        relevance += 0.35;
        reasons.push(`covers service ${sharedServices.join(', ')}`);
      }
      if ((sims[idx] ?? 0) >= 0.12) reasons.push(`semantic similarity ${(sims[idx] ?? 0).toFixed(2)}`);
      return { adr, relevance: Math.round(relevance * 1000) / 1000, reasons };
    })
    .sort((a, b) => b.relevance - a.relevance || a.adr.page.title.localeCompare(b.adr.page.title));
}

const ADR_DEDUCTION: Record<Severity, number> = { critical: 50, high: 28, medium: 12, low: 5, info: 0 };
export const RELEVANCE_THRESHOLD = 0.1;

export interface AdrAnalysis {
  evidence: Evidence[];
  inScope: AdrScopeMatch[];
  applicableConstraints: AdrConstraint[];
  ignoredSuperseded: ParsedAdr[];
}

export function analyzeAdrs(change: ChangeDescriptor, pages: ConfluencePageRef[], rules: AdrRule[]): AdrAnalysis {
  const parsed = pages.map(parseAdr);
  const ignoredSuperseded = parsed.filter((p) => ['superseded', 'deprecated', 'rejected'].includes(p.status));
  const active = parsed.filter((p) => !ignoredSuperseded.includes(p));
  const scoped = scopeAdrs(change, active);
  const inScope = scoped.filter((s) => s.relevance >= RELEVANCE_THRESHOLD);
  const changeConcepts = detectConcepts(change.text, rules.flatMap((r) => r.conflictsWith));
  const changeIds = new Set(changeConcepts.map((c) => c.conceptId));
  const phraseFor = (id: string) => changeConcepts.find((c) => c.conceptId === id)?.phrase ?? id;

  const evidence: Evidence[] = [];
  const applicableConstraints: AdrConstraint[] = [];

  for (const match of inScope) {
    const strong = match.relevance >= 0.45;
    const findings = new Map<string, Evidence>();
    for (const c of match.adr.constraints) {
      applicableConstraints.push(c);
      let violated: { proposed: string; protectedConcept: string } | undefined;
      if (c.force === 'MUST_NOT' || c.force === 'SHOULD_NOT') {
        const hit = c.concepts.find((id) => changeIds.has(id));
        if (hit) violated = { proposed: hit, protectedConcept: hit };
      } else {
        for (const protectedConcept of c.concepts) {
          // A change that also adopts the mandated concept is aligned with the ADR, not violating it.
          if (changeIds.has(protectedConcept)) continue;
          const proposed = [...changeIds].find((id) => conceptsConflict(id, protectedConcept));
          if (proposed) {
            violated = { proposed, protectedConcept };
            break;
          }
        }
      }
      if (!violated) continue;
      const hard = c.force === 'MUST' || c.force === 'MUST_NOT';
      const severity: Severity = hard ? (strong ? 'critical' : 'high') : 'medium';
      const id = `adr:${c.pageId}:${violated.proposed}`;
      const negated = c.force === 'MUST_NOT' || c.force === 'SHOULD_NOT';
      const existing = findings.get(id);
      // Keep the strongest finding per concept; on a tie prefer an explicit prohibition as the quoted evidence.
      if (existing && (rankSeverity(existing.severity) < rankSeverity(severity) || (rankSeverity(existing.severity) === rankSeverity(severity) && (existing.detail.includes('explicitly forbids') || !negated)))) continue;
      const isAdrStatusProposed = match.adr.status === 'proposed';
      const finalSeverity: Severity = isAdrStatusProposed ? downgrade(severity) : severity;
      findings.set(id, {
        id,
        pillar: 'adr',
        severity: finalSeverity,
        title: `Conflicts with ${match.adr.page.title}`,
        detail: negated
          ? `The change proposes ${conceptLabel(violated.proposed)} (“${phraseFor(violated.proposed)}”), which this ADR explicitly forbids.`
          : `The change proposes ${conceptLabel(violated.proposed)} (“${phraseFor(violated.proposed)}”), which is in tension with the mandated ${conceptLabel(violated.protectedConcept)}.`,
        snippet: c.sentence,
        citation: `${match.adr.page.title} › ${c.section}${isAdrStatusProposed ? ' (ADR status: proposed)' : ''}`,
        source: 'confluence',
        url: c.pageUrl,
        nodeId: `page:${c.pageId}`,
        blocking: finalSeverity === 'critical',
        deduction: ADR_DEDUCTION[finalSeverity],
      });
    }
    evidence.push(...[...findings.values()].sort((a, b) => rankSeverity(a.severity) - rankSeverity(b.severity)).slice(0, 3));
  }

  // Org-level policy rules from the Living ADR registry.
  for (const rule of rules.filter((r) => r.enabled)) {
    const proposed = rule.conflictsWith.find((id) => changeIds.has(CONCEPT_ID(id)));
    if (!proposed) continue;
    const conceptId = CONCEPT_ID(proposed);
    if (evidence.some((e) => e.id.endsWith(`:${conceptId}`))) continue; // already cited by a concrete ADR page
    evidence.push({
      id: `rule:${rule.id}:${conceptId}`,
      pillar: 'adr',
      severity: rule.severity,
      title: `Policy rule: ${rule.name}`,
      detail: `${rule.description} Detected ${conceptLabel(conceptId)} (“${phraseFor(conceptId)}”) in the proposed change.`,
      citation: `BlastRadius ADR registry › ${rule.source === 'builtin' ? 'Built-in rule' : 'Custom rule'}`,
      source: 'blastradius',
      blocking: rule.severity === 'critical',
      deduction: ADR_DEDUCTION[rule.severity],
    });
  }

  for (const sup of ignoredSuperseded) {
    if (!change.linkedPageIds.includes(sup.page.id)) continue;
    evidence.push({
      id: `adr-superseded:${sup.page.id}`,
      pillar: 'adr',
      severity: 'info',
      title: `Linked ADR is ${sup.status}`,
      detail: `${sup.page.title} is marked ${sup.status}; BlastRadius ignores it for conflicts. Link the superseding ADR instead.`,
      source: 'confluence',
      url: sup.page.url,
      nodeId: `page:${sup.page.id}`,
      blocking: false,
      deduction: 0,
    });
  }

  return { evidence, inScope, applicableConstraints, ignoredSuperseded };
}

function CONCEPT_ID(idOrKeyword: string): string {
  return CONCEPT_BY_ID.has(idOrKeyword) ? idOrKeyword : `kw:${normalize(idOrKeyword)}`;
}

export function rankSeverity(s: Severity): number {
  return { critical: 0, high: 1, medium: 2, low: 3, info: 4 }[s];
}

function downgrade(s: Severity): Severity {
  return ({ critical: 'high', high: 'medium', medium: 'low', low: 'low', info: 'info' } as const)[s];
}
