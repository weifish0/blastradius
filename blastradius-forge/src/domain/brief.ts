/**
 * Go/No-Go Release Readiness Brief — rendered as ADF for Confluence (atlas_doc_format).
 */
import { bulletList, code, doc, expand, heading, link, panel, paragraph, rule, status, strong, table, text, type AdfDoc, type AdfNode } from './adf';
import { verdictLabel } from './scoring';
import type { Assessment, Evidence, McpAuditEntry, Severity, Waiver } from './types';

const SEV_COLOR: Record<Severity, 'red' | 'yellow' | 'blue' | 'neutral' | 'purple'> = { critical: 'red', high: 'red', medium: 'yellow', low: 'blue', info: 'neutral' };

export function briefTitle(a: Assessment): string {
  const summary = a.issueSummary.length > 120 ? `${a.issueSummary.slice(0, 117)}…` : a.issueSummary;
  return `Go/No-Go Brief · ${a.issueKey} · ${summary}`;
}

function evidenceLine(e: Evidence): AdfNode[] {
  const parts: AdfNode[] = [status(e.waived ? 'WAIVED' : e.severity.toUpperCase(), e.waived ? 'purple' : SEV_COLOR[e.severity]), text(' '), strong(e.title), text(` — ${e.detail}`)];
  if (e.citation) parts.push(text(` (${e.citation})`));
  if (e.url) parts.push(text(' '), link('Open source ↗', e.url));
  return parts;
}

export interface BriefExtras {
  waivers: Waiver[];
  audit: McpAuditEntry[];
  generatedBy: string;
  generatedAt: number;
}

export function buildBriefAdf(a: Assessment, extras: BriefExtras): AdfDoc {
  const verdictColor = a.verdict === 'SAFE_TO_SHIP' ? 'green' : a.verdict === 'SHIP_WITH_CAUTION' ? 'yellow' : 'red';
  const panelType = a.verdict === 'SAFE_TO_SHIP' ? 'success' : a.verdict === 'SHIP_WITH_CAUTION' ? 'warning' : 'error';
  const decision = a.verdict === 'SAFE_TO_SHIP' ? 'GO' : a.verdict === 'SHIP_WITH_CAUTION' ? 'GO WITH CONDITIONS' : 'NO-GO';
  const active = a.evidence.filter((e) => e.severity !== 'info');
  const approved = extras.waivers.filter((w) => w.status === 'APPROVED');
  const pending = extras.waivers.filter((w) => w.status === 'PENDING');
  const agentCalls = extras.audit.filter((e) => e.issueKey === a.issueKey);

  return doc(
    panel(
      panelType,
      paragraph(strong('Decision: '), status(decision, verdictColor), text('  '), strong('Ship Confidence: '), text(`${a.score}/100`), text('  '), strong('Verdict: '), text(verdictLabel(a.verdict))),
      paragraph(text(a.verdictReason)),
    ),
    paragraph(
      strong('Change: '),
      link(`${a.issueKey} — ${a.issueSummary}`, a.issueUrl),
      text(a.fixVersions.length ? `  ·  Release: ${a.fixVersions.join(', ')}` : '  ·  No release assigned'),
    ),
    heading(2, 'Readiness by pillar'),
    table(
      ['Pillar', 'Weight', 'Score', 'Summary'],
      a.pillars.map((p) => [[text(p.label)], [text(`${Math.round(p.weight * 100)}%`)], [status(String(p.score), p.score >= 80 ? 'green' : p.score >= 50 ? 'yellow' : 'red')], [text(p.summary)]]),
    ),
    heading(2, a.blockers.length ? `Blockers (${a.blockers.length})` : 'Blockers'),
    a.blockers.length ? bulletList(a.blockers.map(evidenceLine)) : paragraph(text('No unwaived blockers.')),
    heading(2, 'Risks to mitigate'),
    active.filter((e) => !e.blocking).length
      ? bulletList(active.filter((e) => !e.blocking).slice(0, 12).map(evidenceLine))
      : paragraph(text('No additional risks detected.')),
    heading(2, 'Blast radius'),
    paragraph(
      text(
        `${a.graph.stats.nodeCount} connected entities across ${a.graph.stats.productsTouched.join(', ')} · ${a.graph.stats.downstreamIssues} downstream work items · ${a.graph.stats.peopleAffected} people · ${a.graph.stats.teamsAffected} teams · max depth ${a.graph.stats.maxHops} hops.`,
      ),
    ),
    a.graph.criticalPaths.length
      ? bulletList(
          a.graph.criticalPaths.slice(0, 5).map((path) => [
            text(
              path
                .map((id) => a.graph.nodes.find((n) => n.id === id)?.label ?? id)
                .join('  →  '),
            ),
          ]),
        )
      : paragraph(text('No critical risk paths.')),
    heading(2, 'Risk waivers'),
    approved.length || pending.length
      ? table(
          ['Status', 'Requested by', 'Waived evidence', 'Expires (UTC)', 'Integrity (SHA-256)'],
          [...approved, ...pending].map((w) => [
            [status(w.status, w.status === 'APPROVED' ? 'purple' : 'yellow')],
            [text(w.requestedByType === 'agent' ? `AI agent · ${w.requesterAgent}` : 'Human')],
            [text(w.waivedEvidenceIds.join(', '))],
            [text(new Date(w.expiresAt).toISOString().slice(0, 16).replace('T', ' '))],
            [code(`${w.integrityHash.slice(0, 24)}…`)],
          ]),
        )
      : paragraph(text('No waivers recorded.')),
    heading(2, 'AI coding agent pre-flight'),
    agentCalls.length
      ? bulletList(agentCalls.slice(0, 6).map((e) => [strong(e.agentName), text(` called ${e.tool} → ${e.decision}${e.score !== undefined ? ` (${e.score}/100)` : ''} at ${new Date(e.createdAt).toISOString().slice(0, 16).replace('T', ' ')} UTC`)]))
      : paragraph(text('No external AI agent checked this change through the BlastRadius MCP server.')),
    expand(
      'Context sources & audit trail',
      bulletList(a.sources.map((s) => [strong(`${s.source}: `), text(`${s.state} — ${s.detail}`)])),
      paragraph(strong('Assessment fingerprint: '), code(a.fingerprint)),
      paragraph(text(`Engine v${a.engineVersion} · assessed ${new Date(a.assessedAt).toISOString().replace('T', ' ').slice(0, 19)} UTC · trigger: ${a.trigger}`)),
    ),
    rule(),
    paragraph(text(`Generated by BlastRadius for ${extras.generatedBy} at ${new Date(extras.generatedAt).toISOString().replace('T', ' ').slice(0, 16)} UTC. Re-publish from the Jira issue panel to refresh.`)),
  );
}
