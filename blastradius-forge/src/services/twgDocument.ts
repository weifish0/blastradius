/**
 * Maps a BlastRadius assessment to a Teamwork Graph `atlassian:document` object so risk decisions become
 * first-class, searchable org context (Rovo search, Teamwork Graph queries) next to the Jira work item.
 */
import { verdictLabel } from '../domain/scoring';
import type { Assessment } from '../domain/types';

export const TWG_SCHEMA_VERSION = '1.0';

export function assessmentDocumentId(issueKey: string): string {
  return `blastradius-assessment-${issueKey.toLowerCase()}`;
}

export function toTwgDocument(a: Assessment): Record<string, unknown> {
  const iso = new Date(a.assessedAt).toISOString();
  const lines = [
    `BlastRadius ship confidence for ${a.issueKey}: ${a.score}/100 — ${verdictLabel(a.verdict)}.`,
    a.verdictReason,
    ...a.pillars.map((p) => `${p.label}: ${p.score}/100 — ${p.summary}`),
    ...a.blockers.map((b) => `BLOCKER ${b.id}: ${b.title}. ${b.detail}${b.citation ? ` (${b.citation})` : ''}`),
    `Blast radius: ${a.graph.stats.nodeCount} entities, ${a.graph.stats.downstreamIssues} downstream work items, ${a.graph.stats.teamsAffected} teams.`,
    `Fingerprint ${a.fingerprint} · engine ${a.engineVersion}.`,
  ];
  return {
    schemaVersion: TWG_SCHEMA_VERSION,
    id: assessmentDocumentId(a.issueKey),
    updateSequenceNumber: a.assessedAt,
    displayName: `BlastRadius · ${a.issueKey} · ${verdictLabel(a.verdict)} (${a.score}/100)`,
    description: a.verdictReason.slice(0, 250),
    url: a.issueUrl,
    createdAt: iso,
    lastUpdatedAt: iso,
    permissions: { accessControls: [{ principals: [{ type: 'ATLASSIAN_WORKSPACE' }] }] },
    'atlassian:document': {
      type: { category: 'DOCUMENT', mimeType: 'text/plain' },
      content: { mimeType: 'text/plain', text: lines.join('\n').slice(0, 30_000) },
      labels: ['blastradius', a.verdict.toLowerCase(), a.projectKey.toLowerCase(), a.issueKey.toLowerCase()],
    },
  };
}
