/**
 * Ship Confidence scoring engine (0–100).
 *
 * Deterministic: identical ChangeContext + clock → identical Assessment (verified by tests).
 * Transparent: every point deducted is attached to an Evidence item with a citation and a deep link.
 */
import { analyzeAdrs, rankSeverity } from './adr';
import { priorityRank } from './classify';
import { analyzeDependencies, dependencyEvidence } from './dependencies';
import { buildBlastGraph } from './graph';
import { sha256Of } from './hash';
import { containsPhrase, detectConcepts } from './lexicon';
import { matchPostmortems, postmortemEvidence } from './postmortem';
import { clamp, normalize, serviceTags } from './text';
import type { Assessment, AssessmentTrigger, ChangeContext, Evidence, PillarId, PillarScore, Severity, Verdict } from './types';
import { issueSnapshotHash, verifyWaiver } from './waiver';

export const ENGINE_VERSION = '1.4.0';

export const PILLARS: { id: PillarId; label: string; weight: number }[] = [
  { id: 'incidents', label: 'Active incidents & freeze windows', weight: 0.25 },
  { id: 'adr', label: 'Living ADR & policy compliance', weight: 0.25 },
  { id: 'dependencies', label: 'Dependency & downstream blast radius', weight: 0.2 },
  { id: 'postmortems', label: 'Historical postmortem signals', weight: 0.15 },
  { id: 'governance', label: 'Sign-off & governance readiness', weight: 0.15 },
];

export const THRESHOLDS = { blocked: 50, caution: 80 } as const;
const HOUR = 3_600_000;

export function changeText(ctx: ChangeContext): string {
  return [ctx.issue.summary, ctx.issue.description, ctx.proposedChange ?? '', ctx.issue.labels.join(' '), ctx.issue.components.join(' ')].join('\n');
}

export function changeServices(ctx: ChangeContext): string[] {
  return serviceTags(ctx.issue.labels, ctx.issue.components);
}

/* ------------------------------------------------------------------ incidents & freezes */

export function incidentEvidence(ctx: ChangeContext, now: number): Evidence[] {
  const services = changeServices(ctx);
  const text = normalize(changeText(ctx));
  const ev: Evidence[] = [];
  for (const inc of ctx.incidents) {
    const incTags = serviceTags(inc.labels, inc.components);
    const sharedTags = incTags.filter((t) => services.includes(t));
    const mentions = services.filter((s) => normalize(inc.summary).includes(s.replace(/-/g, ' ')) || normalize(inc.summary).includes(s));
    const incMentionsChange = incTags.some((t) => t.length > 3 && text.includes(t.replace(/-/g, ' ')));
    const relevant = sharedTags.length > 0 || mentions.length > 0 || incMentionsChange;
    const rank = priorityRank(inc.priority);
    let severity: Severity;
    if (!relevant) severity = rank <= 1 ? 'low' : 'info';
    else severity = rank <= 1 ? 'critical' : rank === 2 ? 'high' : 'medium';
    if (severity === 'info') continue;
    const shared = [...new Set([...sharedTags, ...mentions])];
    ev.push({
      id: `incident:${inc.key}`,
      pillar: 'incidents',
      severity,
      title: relevant ? `Active ${inc.priority} incident on ${shared.join(', ') || 'a related service'}` : `Active ${inc.priority} incident elsewhere`,
      detail: `${inc.key} “${inc.summary}” is ${inc.status}${inc.source === 'jsm' ? ' in Jira Service Management' : ''}.${relevant ? ' Shipping into a degraded service multiplies recovery risk.' : ' Not linked to this change, but on-call capacity is reduced.'}`,
      source: inc.source,
      url: inc.url,
      nodeId: `incident:${inc.key}`,
      blocking: severity === 'critical',
      deduction: { critical: 65, high: 32, medium: 12, low: 4, info: 0 }[severity],
    });
  }
  for (const fw of ctx.freezeWindows) {
    const inProject = fw.projectKeys.length === 0 || fw.projectKeys.includes(ctx.issue.projectKey);
    const inService = fw.services.length === 0 || fw.services.some((s) => services.includes(normalize(s).replace(/\s+/g, '-')));
    if (!inProject || !inService) continue;
    const active = now >= fw.startsAt && now <= fw.endsAt;
    const upcomingHours = (fw.startsAt - now) / HOUR;
    const releaseInside = ctx.issue.fixVersions.find((v) => {
      if (!v.releaseDate || v.released) return false;
      const t = Date.parse(`${v.releaseDate}T12:00:00Z`);
      return t >= fw.startsAt && t <= fw.endsAt;
    });
    const window = `${new Date(fw.startsAt).toISOString().slice(0, 16).replace('T', ' ')} → ${new Date(fw.endsAt).toISOString().slice(0, 16).replace('T', ' ')} UTC`;
    if (active) {
      const severity: Severity = fw.enforcement === 'hard' ? 'critical' : 'high';
      ev.push({
        id: `freeze:${fw.id}`,
        pillar: 'incidents',
        severity,
        title: `${fw.enforcement === 'hard' ? 'Hard' : 'Soft'} change freeze active: ${fw.name}`,
        detail: `${fw.reason} Window: ${window}.`,
        source: 'blastradius',
        nodeId: `freeze:${fw.id}`,
        blocking: severity === 'critical',
        deduction: severity === 'critical' ? 70 : 30,
      });
    } else if (releaseInside) {
      ev.push({
        id: `freeze-release:${fw.id}:${releaseInside.id}`,
        pillar: 'incidents',
        severity: fw.enforcement === 'hard' ? 'high' : 'medium',
        title: `Release ${releaseInside.name} lands inside ${fw.name}`,
        detail: `Planned release date ${releaseInside.releaseDate} falls in the freeze window (${window}). Move the release or request a waiver.`,
        source: 'blastradius',
        nodeId: `freeze:${fw.id}`,
        blocking: false,
        deduction: fw.enforcement === 'hard' ? 28 : 14,
      });
    } else if (upcomingHours > 0 && upcomingHours <= 72) {
      ev.push({
        id: `freeze-upcoming:${fw.id}`,
        pillar: 'incidents',
        severity: 'medium',
        title: `${fw.name} starts in ${Math.round(upcomingHours)}h`,
        detail: `Ship and verify before ${new Date(fw.startsAt).toISOString().slice(0, 16).replace('T', ' ')} UTC or wait until the freeze ends. ${fw.reason}`,
        source: 'blastradius',
        nodeId: `freeze:${fw.id}`,
        blocking: false,
        deduction: 10,
      });
    }
  }
  return ev;
}

/* ------------------------------------------------------------------ governance */

export function governanceEvidence(ctx: ChangeContext, now: number, adrEvidence: Evidence[]): Evidence[] {
  const ev: Evidence[] = [];
  const key = ctx.issue.key;
  const text = changeText(ctx);
  if (!ctx.issue.assignee) {
    ev.push({ id: `gov-owner:${key}`, pillar: 'governance', severity: 'medium', title: 'No accountable owner', detail: 'Assign an owner who will be on point during rollout and rollback.', source: 'jira', url: ctx.issue.url, blocking: false, deduction: 15 });
  }
  if (ctx.issue.fixVersions.length === 0) {
    ev.push({ id: `gov-release:${key}`, pillar: 'governance', severity: 'low', title: 'Not attached to a release', detail: 'Set a Fix Version so release managers see this change in readiness reviews.', source: 'jira', url: ctx.issue.url, blocking: false, deduction: 6 });
  }
  const hasRollback =
    detectConcepts(text).some((c) => c.conceptId === 'progressive-delivery') ||
    ['rollback', 'roll back', 'revert plan', 'rollback plan', 'backout plan', 'back-out plan'].some((p) => containsPhrase(text, p)) ||
    ctx.linkedPages.some((p) => p.kind === 'runbook');
  if (!hasRollback) {
    ev.push({ id: `gov-rollback:${key}`, pillar: 'governance', severity: 'medium', title: 'No rollback strategy documented', detail: 'Mention a feature flag, canary or rollback plan in the issue, or link a runbook.', source: 'jira', url: ctx.issue.url, blocking: false, deduction: 12 });
  }
  if (!ctx.linkedPages.some((p) => p.kind === 'adr' || p.kind === 'other' || p.kind === 'runbook')) {
    ev.push({ id: `gov-design:${key}`, pillar: 'governance', severity: 'low', title: 'No design doc linked', detail: 'Link the design doc or ADR from the Jira issue so reviewers share the same context.', source: 'jira', url: ctx.issue.url, blocking: false, deduction: 5 });
  }
  const pending = ctx.waivers.filter((w) => w.status === 'PENDING' && now <= w.expiresAt);
  for (const w of pending) {
    ev.push({
      id: `gov-waiver-pending:${w.id}`,
      pillar: 'governance',
      severity: 'medium',
      title: `${w.requestedByType === 'agent' ? `AI agent (${w.requesterAgent})` : 'A teammate'} requested a risk waiver`,
      detail: `Awaiting human approval: “${w.justification}”`,
      snippet: `integrity ${w.integrityHash.slice(0, 16)}…`,
      source: w.requestedByType === 'agent' ? 'mcp' : 'blastradius',
      nodeId: w.requestedByType === 'agent' ? `agent:${w.requesterAgent}` : undefined,
      blocking: false,
      deduction: 8,
    });
  }
  for (const w of ctx.waivers.filter((x) => x.status === 'APPROVED' && x.selfApproved && verifyWaiver(x, now) === 'valid')) {
    ev.push({ id: `gov-waiver-self:${w.id}`, pillar: 'governance', severity: 'low', title: 'Self-approved waiver on record', detail: 'The requester approved their own waiver. Consider a second reviewer for separation of duties.', source: 'blastradius', blocking: false, deduction: 4 });
  }
  const unwaivedAdr = adrEvidence.filter((e) => rankSeverity(e.severity) <= 1 && !e.waived);
  if (unwaivedAdr.length) {
    const owners = ctx.teamworkGraph.adrContributors.flatMap((c) => c.people.map((p) => p.displayName));
    ev.push({
      id: `gov-adr-signoff:${key}`,
      pillar: 'governance',
      severity: 'medium',
      title: 'Architecture sign-off required',
      detail: owners.length
        ? `ADR owners identified via Teamwork Graph must review: ${[...new Set(owners)].slice(0, 5).join(', ')}.`
        : 'An ADR owner or architecture reviewer must approve the deviation (or the ADR must be superseded).',
      source: owners.length ? 'teamwork-graph' : 'confluence',
      blocking: false,
      deduction: 10,
    });
  }
  const aiAssisted = ctx.issue.labels.some((l) => /^(ai|agent|copilot|cursor|claude)[-_]?(assisted|generated|authored)?$/i.test(l) || /ai-(assisted|generated)/i.test(l));
  if (ctx.preflight.checked) {
    ev.push({
      id: `gov-preflight:${key}`,
      pillar: 'governance',
      severity: 'info',
      title: `AI pre-flight recorded (${ctx.preflight.agentName ?? 'agent'})`,
      detail: `An external coding agent checked organizational context ${ctx.preflight.callCount} time(s) via MCP before coding. Last decision: ${ctx.preflight.verdict ?? 'n/a'}.`,
      source: 'mcp',
      nodeId: `agent:${ctx.preflight.agentName ?? 'agent'}`,
      blocking: false,
      deduction: 0,
    });
  } else if (aiAssisted) {
    ev.push({ id: `gov-preflight-missing:${key}`, pillar: 'governance', severity: 'low', title: 'AI-assisted change without MCP pre-flight', detail: 'This issue is labelled as AI-assisted but no coding agent called check_ship_confidence before writing code.', source: 'mcp', blocking: false, deduction: 6 });
  }
  return ev;
}

/* ------------------------------------------------------------------ assessment */

function pillarSummary(id: PillarId, ev: Evidence[]): string {
  const active = ev.filter((e) => e.severity !== 'info');
  if (active.length === 0) {
    return {
      incidents: 'No related incidents or freeze windows.',
      adr: 'No ADR or policy conflicts detected.',
      dependencies: 'No unresolved blockers or downstream fan-out.',
      postmortems: 'No recurring failure modes from past postmortems.',
      governance: 'Ownership, release and rollback signals are in place.',
    }[id];
  }
  const worst = [...active].sort((a, b) => rankSeverity(a.severity) - rankSeverity(b.severity))[0]!;
  return `${active.length} finding${active.length === 1 ? '' : 's'} · worst: ${worst.title}`;
}

export interface AssessOptions {
  now: number;
  trigger: AssessmentTrigger;
}

export function assess(ctx: ChangeContext, opts: AssessOptions): Assessment {
  const { now } = opts;
  const text = changeText(ctx);
  const services = changeServices(ctx);

  const adr = analyzeAdrs({ text, services, linkedPageIds: ctx.linkedPages.map((p) => p.id) }, ctx.adrPages, ctx.adrRules);
  const deps = analyzeDependencies(ctx.dependencyGraph);
  const pmMatches = matchPostmortems({ text, services }, ctx.postmortemPages, now);

  let evidence: Evidence[] = [
    ...incidentEvidence(ctx, now),
    ...adr.evidence,
    ...dependencyEvidence(deps, ctx.issue.key),
    ...postmortemEvidence(pmMatches),
  ];

  // Apply valid waivers before governance so governance can see what remains unwaived.
  const snapshotHash = issueSnapshotHash(ctx.issue);
  const validWaivers = ctx.waivers.filter((w) => verifyWaiver(w, now, ctx.issue) === 'valid');
  const waiversApplied = new Set<string>();
  evidence = evidence.map((e) => {
    const w = validWaivers.find((x) => x.waivedEvidenceIds.includes(e.id));
    if (!w) return e;
    waiversApplied.add(w.id);
    return { ...e, waived: true, waiverId: w.id, blocking: false, deduction: Math.round(e.deduction * 0.5) };
  });
  // Surface waivers that no longer apply so humans know why a blocker came back.
  for (const w of ctx.waivers.filter((x) => x.status === 'APPROVED')) {
    const validity = verifyWaiver(w, now, ctx.issue);
    if (validity === 'valid') continue;
    evidence.push({
      id: `waiver-invalid:${w.id}`,
      pillar: 'governance',
      severity: validity === 'tampered' ? 'critical' : 'low',
      title: validity === 'tampered' ? 'Waiver integrity check FAILED' : validity === 'expired' ? 'Risk waiver expired' : 'Risk waiver voided by issue changes',
      detail:
        validity === 'tampered'
          ? `Waiver ${w.id} no longer matches its SHA-256 integrity hash — treat as tampered.`
          : validity === 'expired'
            ? `Waiver ${w.id} expired ${new Date(w.expiresAt).toISOString().slice(0, 16).replace('T', ' ')} UTC; waived blockers are active again.`
            : `The issue changed materially after waiver ${w.id} was granted (snapshot ${w.issueSnapshotHash.slice(0, 10)}… ≠ ${snapshotHash.slice(0, 10)}…).`,
      source: 'blastradius',
      blocking: validity === 'tampered',
      deduction: validity === 'tampered' ? 40 : 3,
    });
  }
  evidence.push(...governanceEvidence(ctx, now, evidence.filter((e) => e.pillar === 'adr')));

  const pillars: PillarScore[] = PILLARS.map((p) => {
    const pe = evidence.filter((e) => e.pillar === p.id).sort(evidenceOrder);
    const score = clamp(100 - pe.reduce((s, e) => s + e.deduction, 0), 0, 100);
    return { ...p, score, summary: pillarSummary(p.id, pe), evidence: pe };
  });
  const score = Math.round(pillars.reduce((s, p) => s + p.score * p.weight, 0));
  evidence.sort(evidenceOrder);
  const blockers = evidence.filter((e) => e.blocking);
  const highOpen = evidence.filter((e) => e.severity === 'high' && !e.waived);

  let verdict: Verdict;
  let verdictReason: string;
  if (blockers.length) {
    verdict = 'BLOCKED';
    verdictReason = `${blockers.length} unwaived blocker${blockers.length === 1 ? '' : 's'}: ${blockers[0]!.title}${blockers.length > 1 ? ` (+${blockers.length - 1} more)` : ''}.`;
  } else if (score < THRESHOLDS.blocked) {
    verdict = 'BLOCKED';
    verdictReason = `Confidence ${score} is below the ${THRESHOLDS.blocked} ship threshold.`;
  } else if (score < THRESHOLDS.caution || highOpen.length) {
    verdict = 'SHIP_WITH_CAUTION';
    verdictReason = highOpen.length ? `${highOpen.length} high-severity risk${highOpen.length === 1 ? '' : 's'} to mitigate: ${highOpen[0]!.title}.` : `Confidence ${score} is below the ${THRESHOLDS.caution} safe threshold.`;
  } else {
    verdict = 'SAFE_TO_SHIP';
    verdictReason = waiversApplied.size ? `No open blockers (${waiversApplied.size} waiver${waiversApplied.size === 1 ? '' : 's'} applied).` : 'No blockers and no high-severity risks across all five pillars.';
  }

  const graph = buildBlastGraph(ctx, { evidence, deps, verdict, adrInScope: adr.inScope.map((m) => m.adr.page.id), pmMatches });
  const fingerprint = sha256Of({
    engine: ENGINE_VERSION,
    snapshot: snapshotHash,
    evidence: evidence.map((e) => [e.id, e.severity, e.deduction, Boolean(e.waived)]),
    sources: ctx.sources.map((s) => [s.source, s.state]),
  });

  return {
    issueKey: ctx.issue.key,
    issueSummary: ctx.issue.summary,
    projectKey: ctx.issue.projectKey,
    score,
    verdict,
    verdictReason,
    pillars,
    evidence,
    blockers,
    graph,
    sources: ctx.sources,
    waiversApplied: [...waiversApplied].sort(),
    preflight: ctx.preflight,
    fingerprint,
    issueSnapshotHash: snapshotHash,
    engineVersion: ENGINE_VERSION,
    assessedAt: now,
    fixVersions: ctx.issue.fixVersions.map((v) => v.name),
    issueUrl: ctx.issue.url,
    trigger: opts.trigger,
  };
}

export function evidenceOrder(a: Evidence, b: Evidence): number {
  return Number(b.blocking) - Number(a.blocking) || Number(Boolean(a.waived)) - Number(Boolean(b.waived)) || rankSeverity(a.severity) - rankSeverity(b.severity) || b.deduction - a.deduction || a.id.localeCompare(b.id);
}

export function decisionFor(verdict: Verdict): 'ALLOWED' | 'WARNED' | 'BLOCKED' {
  return verdict === 'SAFE_TO_SHIP' ? 'ALLOWED' : verdict === 'SHIP_WITH_CAUTION' ? 'WARNED' : 'BLOCKED';
}

export function verdictLabel(verdict: Verdict): string {
  return verdict === 'SAFE_TO_SHIP' ? 'Safe to ship' : verdict === 'SHIP_WITH_CAUTION' ? 'Ship with caution' : 'Blocked';
}
