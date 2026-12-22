/**
 * BlastRadius tool surface — exposed identically through:
 *   • `rovo:mcp`   → external AI coding agents (Claude Code, Cursor, ChatGPT, Rovo Dev) via mcp.atlassian.com
 *   • `rovo:agent` → the BlastRadius Release Officer in Rovo chat (same Forge actions)
 *   • scripts/simulate-mcp-agent.ts → local verification against a fake Atlassian site
 *
 * Every invocation is written to the MCP Pre-Flight Audit Log with tool, agent, scope, decision and latency.
 */
import { assertIssueKey } from '../adapters/jira';
import { decisionFor, verdictLabel } from '../domain/scoring';
import type { Actor, McpDecision } from '../domain/types';
import { GuardrailError } from '../domain/waiver';
import { describeError } from '../platform/http';
import { activeAdrsForScope } from './adrRegistry';
import { assessIssue, compactAssessment, DEMO_LABEL, getOrAssess } from './assessmentService';
import { publishBrief } from './briefService';
import type { Deps } from './deps';
import { readinessForProject } from './readinessBoard';
import { requestWaiver } from './waiverService';

export type ToolName = 'check_ship_confidence' | 'get_active_adrs_for_scope' | 'get_blast_radius_graph' | 'request_risk_waiver' | 'generate_release_brief' | 'get_release_readiness';

export interface ToolInputSpec {
  title: string;
  description: string;
  type: 'string' | 'integer' | 'number' | 'boolean';
  required: boolean;
}

export interface ToolSpec {
  name: ToolName;
  title: string;
  actionVerb: 'GET' | 'CREATE';
  description: string;
  inputs: Record<string, ToolInputSpec>;
}

const AGENT_INPUT: ToolInputSpec = {
  title: 'Agent name',
  description: 'Name of the calling AI agent for the audit log, e.g. claude-code, cursor, rovo-dev, chatgpt.',
  type: 'string',
  required: false,
};

/** Single source of truth for tool contracts. manifest.yml is checked against this by tests. */
export const TOOL_SPECS: ToolSpec[] = [
  {
    name: 'check_ship_confidence',
    title: 'Check ship confidence',
    actionVerb: 'GET',
    description: 'Pre-flight org risk check for a Jira issue before coding or opening a PR: 0-100 confidence, ALLOWED/WARNED/BLOCKED, blockers with ADR, incident and freeze citations.',
    inputs: {
      issueKey: { title: 'Issue key', description: 'Jira issue key of the change, e.g. PAY-142.', type: 'string', required: true },
      plannedChange: { title: 'Planned change', description: 'What the agent intends to implement (approach, libraries, data flow). Evaluated against ADRs and postmortems.', type: 'string', required: false },
      filesTouched: { title: 'Files touched', description: 'Comma-separated paths or modules the agent plans to modify.', type: 'string', required: false },
      agentName: AGENT_INPUT,
    },
  },
  {
    name: 'get_active_adrs_for_scope',
    title: 'Get active ADRs for scope',
    actionVerb: 'GET',
    description: 'Returns the accepted Confluence ADRs and RFC-2119 constraints (MUST / MUST NOT) that govern a service, component or keyword scope, with exact citations.',
    inputs: {
      scope: { title: 'Scope', description: 'Service, component or keywords, e.g. "payments-ledger async settlement".', type: 'string', required: true },
      issueKey: { title: 'Issue key', description: 'Optional Jira issue key to add its services and description to the scope.', type: 'string', required: false },
      agentName: AGENT_INPUT,
    },
  },
  {
    name: 'get_blast_radius_graph',
    title: 'Get blast radius graph',
    actionVerb: 'GET',
    description: 'Returns the downstream impact graph for a Jira issue: blocked work, epics, owners, teams, goals, incidents, ADRs, freeze windows and critical risk paths.',
    inputs: {
      issueKey: { title: 'Issue key', description: 'Jira issue key, e.g. PAY-142.', type: 'string', required: true },
      maxNodes: { title: 'Max nodes', description: 'Maximum nodes to return (5-60, default 30).', type: 'integer', required: false },
      agentName: AGENT_INPUT,
    },
  },
  {
    name: 'request_risk_waiver',
    title: 'Request risk waiver',
    actionVerb: 'CREATE',
    description: 'Files a PENDING risk waiver for blockers on a Jira issue. A human must approve it in Jira; agents can never self-approve. Returns the SHA-256 audit hash.',
    inputs: {
      issueKey: { title: 'Issue key', description: 'Jira issue key with blockers, e.g. PAY-142.', type: 'string', required: true },
      justification: { title: 'Justification', description: 'Why shipping despite the blockers is acceptable (min 20 chars). Shown to approvers.', type: 'string', required: true },
      evidenceIds: { title: 'Evidence ids', description: 'Comma-separated blocker ids from check_ship_confidence. Omit to cover all current blockers.', type: 'string', required: false },
      expiresInHours: { title: 'Expires in hours', description: 'Waiver lifetime in hours (1-720, default 48).', type: 'integer', required: false },
      agentName: AGENT_INPUT,
    },
  },
  {
    name: 'generate_release_brief',
    title: 'Generate release brief',
    actionVerb: 'CREATE',
    description: 'Creates or refreshes the Confluence Go/No-Go release readiness brief for a Jira issue and links it back to the issue.',
    inputs: {
      issueKey: { title: 'Issue key', description: 'Jira issue key, e.g. PAY-142.', type: 'string', required: true },
      agentName: AGENT_INPUT,
    },
  },
  {
    name: 'get_release_readiness',
    title: 'Get release readiness',
    actionVerb: 'GET',
    description: 'Summarises ship confidence for all open work in a Jira project or fix version: blocked, caution and safe issues with scores.',
    inputs: {
      projectKey: { title: 'Project key', description: 'Jira project key, e.g. PAY.', type: 'string', required: true },
      fixVersion: { title: 'Fix version', description: 'Optional release name, e.g. "Payments 2.4".', type: 'string', required: false },
      agentName: AGENT_INPUT,
    },
  },
];

export function sanitizeAgentName(raw: unknown): string {
  const v = typeof raw === 'string' ? raw.toLowerCase().replace(/[^a-z0-9._ -]/g, '').trim().replace(/\s+/g, '-') : '';
  return v.slice(0, 40) || 'unidentified-agent';
}

const str = (v: unknown, max = 4000): string | undefined => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined);
const int = (v: unknown, def: number, min: number, max: number): number => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v) : NaN;
  return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : def;
};

interface ToolOutcome {
  result: Record<string, unknown>;
  decision: McpDecision;
  issueKey?: string;
  scope?: string;
  score?: number;
  summary: string;
  isDemo?: boolean;
}

type Handler = (deps: Deps, actor: Actor, input: Record<string, unknown>) => Promise<ToolOutcome>;

const handlers: Record<ToolName, Handler> = {
  async check_ship_confidence(deps, _actor, input) {
    const issueKey = assertIssueKey(input.issueKey);
    const planned = [str(input.plannedChange), str(input.filesTouched) ? `Files: ${str(input.filesTouched)}` : undefined].filter(Boolean).join('\n');
    const { assessment, context } = await assessIssue(deps, issueKey, { trigger: 'mcp', proposedChange: planned || undefined });
    const decision = decisionFor(assessment.verdict);
    const instructions: string[] = [];
    if (decision === 'BLOCKED') {
      instructions.push('STOP: do not write code or open a PR for this change until the blockers below are resolved or waived by a human.');
      for (const b of assessment.blockers.slice(0, 4)) instructions.push(`Blocker ${b.id}: ${b.title}${b.citation ? ` (see ${b.citation})` : ''}.`);
      instructions.push('If shipping anyway is justified, call request_risk_waiver with a justification; a human must approve it in Jira.');
    } else if (decision === 'WARNED') {
      instructions.push('Proceed carefully: mitigate the risks below in your implementation and mention them in the PR description.');
    } else {
      instructions.push('Cleared: no organizational blockers detected. Keep changes within the stated scope.');
    }
    const adrCitations = assessment.evidence.filter((e) => e.pillar === 'adr' && e.snippet).slice(0, 4).map((e) => ({ id: e.id, adr: e.citation, constraint: e.snippet, url: e.url }));
    return {
      decision,
      issueKey,
      score: assessment.score,
      scope: planned ? planned.slice(0, 200) : undefined,
      isDemo: context.issue.labels.includes(DEMO_LABEL),
      summary: `${issueKey}: ${assessment.score}/100 ${verdictLabel(assessment.verdict)} — ${assessment.verdictReason}`,
      result: { decision, instructions, ...compactAssessment(assessment), adrConstraints: adrCitations, evaluatedPlannedChange: Boolean(planned) },
    };
  },

  async get_active_adrs_for_scope(deps, _actor, input) {
    const scopeInput = str(input.scope, 500);
    if (!scopeInput) throw new GuardrailError('scope is required, e.g. "payments-ledger async settlement".', 'INVALID_INPUT');
    let scope = scopeInput;
    let services: string[] = [];
    let issueKey: string | undefined;
    if (str(input.issueKey)) {
      issueKey = assertIssueKey(input.issueKey);
      const latest = await deps.store.latestAssessment(issueKey);
      if (latest) {
        scope = `${scope} ${latest.issueSummary}`;
        services = latest.graph.nodes.filter((n) => n.kind === 'service').map((n) => n.label);
      }
    }
    const res = await activeAdrsForScope(deps, scope, services);
    const decision: McpDecision = res.conflicts.some((c) => c.blocking) ? 'BLOCKED' : res.conflicts.length ? 'WARNED' : 'ALLOWED';
    return {
      decision,
      issueKey,
      scope: scopeInput,
      summary: `${res.adrs.length} active ADR${res.adrs.length === 1 ? '' : 's'} govern “${scopeInput}”${res.conflicts.length ? `; ${res.conflicts.length} potential conflict(s)` : ''}.`,
      result: {
        decision,
        adrs: res.adrs,
        potentialConflicts: res.conflicts.map((c) => ({ id: c.id, severity: c.severity, title: c.title, detail: c.detail, constraint: c.snippet, citation: c.citation, url: c.url })),
        policyRules: res.policyRules.map((r) => ({ name: r.name, severity: r.severity, description: r.description })),
      },
    };
  },

  async get_blast_radius_graph(deps, _actor, input) {
    const issueKey = assertIssueKey(input.issueKey);
    const maxNodes = int(input.maxNodes, 30, 5, 60);
    const { assessment, cached } = await getOrAssess(deps, issueKey, 15 * 60_000, 'mcp');
    const nodes = assessment.graph.nodes.slice(0, maxNodes);
    const keep = new Set(nodes.map((n) => n.id));
    const label = (id: string) => assessment.graph.nodes.find((n) => n.id === id)?.label ?? id;
    return {
      decision: decisionFor(assessment.verdict),
      issueKey,
      score: assessment.score,
      summary: `${issueKey} touches ${assessment.graph.stats.nodeCount} entities (${assessment.graph.stats.downstreamIssues} downstream work items, ${assessment.graph.criticalPaths.length} critical paths).`,
      result: {
        verdict: assessment.verdict,
        score: assessment.score,
        stats: assessment.graph.stats,
        criticalPaths: assessment.graph.criticalPaths.slice(0, 6).map((p) => p.map(label).join(' → ')),
        nodes: nodes.map((n) => ({ id: n.id, label: n.label, kind: n.kind, product: n.product, severity: n.severity, hops: n.hops, url: n.url })),
        edges: assessment.graph.edges.filter((e) => keep.has(e.source) && keep.has(e.target)).map((e) => ({ source: e.source, target: e.target, relation: e.relation, critical: e.critical })),
        truncated: assessment.graph.nodes.length > maxNodes,
        cached,
      },
    };
  },

  async request_risk_waiver(deps, actor, input) {
    const issueKey = assertIssueKey(input.issueKey);
    const justification = str(input.justification, 2000);
    if (!justification) throw new GuardrailError('justification is required (at least 20 characters).', 'INVALID_INPUT');
    const evidenceIds = (str(input.evidenceIds) ?? '').split(',').map((s) => s.trim()).filter(Boolean);
    // Even if an agent passes approval-looking fields, the domain layer refuses agent approvals.
    if (input.approve === true || input.autoApprove === true || input.status === 'APPROVED') {
      throw new GuardrailError('AI agents cannot approve risk waivers. A human must approve this request in Jira.', 'AGENT_CANNOT_APPROVE');
    }
    const { waiver, commentPosted } = await requestWaiver(deps, actor, { issueKey, evidenceIds, justification, expiresInHours: int(input.expiresInHours, 48, 1, 720), approveImmediately: false });
    return {
      decision: 'WARNED',
      issueKey,
      isDemo: waiver.isDemo,
      summary: `Pending waiver ${waiver.id} for ${issueKey} awaits human approval (hash ${waiver.integrityHash.slice(0, 12)}…).`,
      result: {
        waiverId: waiver.id,
        status: waiver.status,
        requiresHumanApproval: true,
        waivedEvidenceIds: waiver.waivedEvidenceIds,
        expiresAt: new Date(waiver.expiresAt).toISOString(),
        integrityHash: waiver.integrityHash,
        chainHash: waiver.chainHash,
        jiraCommentPosted: commentPosted,
        nextStep: `A human must approve ${waiver.id} in the BlastRadius Pre-Flight panel on ${issueKey}. Re-run check_ship_confidence after approval.`,
      },
    };
  },

  async generate_release_brief(deps, actor, input) {
    const issueKey = assertIssueKey(input.issueKey);
    const r = await publishBrief(deps, actor, issueKey);
    return {
      decision: r.verdict === 'SAFE_TO_SHIP' ? 'ALLOWED' : r.verdict === 'SHIP_WITH_CAUTION' ? 'WARNED' : 'BLOCKED',
      issueKey,
      score: r.score,
      summary: `${r.created ? 'Created' : 'Updated'} Go/No-Go brief for ${issueKey}: ${r.url}`,
      result: { ...r },
    };
  },

  async get_release_readiness(deps, _actor, input) {
    const projectKey = str(input.projectKey, 32)?.toUpperCase();
    if (!projectKey || !/^[A-Z][A-Z0-9_]{0,19}$/.test(projectKey)) throw new GuardrailError('projectKey must be a Jira project key such as PAY.', 'INVALID_INPUT');
    const board = await readinessForProject(deps, projectKey, str(input.fixVersion, 120));
    const blocked = board.rows.filter((r) => r.verdict === 'BLOCKED');
    return {
      decision: blocked.length ? 'BLOCKED' : board.rows.some((r) => r.verdict === 'SHIP_WITH_CAUTION') ? 'WARNED' : 'ALLOWED',
      scope: `${projectKey}${input.fixVersion ? ` / ${String(input.fixVersion)}` : ''}`,
      summary: `${projectKey}: ${board.rows.length} assessed (${blocked.length} blocked), ${board.unassessed.length} not yet scanned.`,
      result: {
        rows: board.rows.slice(0, 25).map((r) => ({ issueKey: r.issueKey, summary: r.summary, score: r.score, verdict: r.verdict, blockers: r.blockers, assessedAt: r.assessedAt ? new Date(r.assessedAt).toISOString() : undefined })),
        unassessed: board.unassessed.slice(0, 25).map((i) => ({ issueKey: i.key, summary: i.summary })),
      },
    };
  },
};

export interface ToolResponse {
  ok: boolean;
  tool: ToolName;
  summary: string;
  decision?: McpDecision;
  data?: Record<string, unknown>;
  error?: { code: string; message: string };
  auditId: string;
  latencyMs: number;
}

export function isToolName(name: string): name is ToolName {
  return TOOL_SPECS.some((t) => t.name === name);
}

export async function runTool(deps: Deps, actor: Actor, tool: ToolName, input: Record<string, unknown>, opts: { isDemo?: boolean } = {}): Promise<ToolResponse> {
  const t0 = Date.now();
  const auditId = deps.newId('mcp');
  const agentActor: Actor = { ...actor, agentName: actor.channel === 'agent' ? sanitizeAgentName(input.agentName ?? actor.agentName) : actor.agentName };
  let response: ToolResponse;
  let outcome: ToolOutcome | undefined;
  try {
    outcome = await handlers[tool](deps, agentActor, input);
    response = { ok: true, tool, summary: outcome.summary, decision: outcome.decision, data: outcome.result, auditId, latencyMs: Date.now() - t0 };
  } catch (err) {
    const code = err instanceof GuardrailError ? err.code : 'TOOL_ERROR';
    const message = err instanceof GuardrailError ? err.message : describeError(err);
    response = { ok: false, tool, summary: `${tool} failed: ${message}`, decision: code === 'AGENT_CANNOT_APPROVE' ? 'BLOCKED' : undefined, error: { code, message }, auditId, latencyMs: Date.now() - t0 };
  }
  try {
    await deps.store.appendAudit({
      id: auditId,
      tool,
      agentName: agentActor.agentName ?? (actor.channel === 'ui' ? 'jira-ui' : 'unidentified-agent'),
      accountId: actor.accountId,
      issueKey: outcome?.issueKey ?? (typeof input.issueKey === 'string' ? input.issueKey.toUpperCase().slice(0, 64) : undefined),
      scope: outcome?.scope ?? (typeof input.scope === 'string' ? input.scope.slice(0, 250) : undefined),
      decision: response.decision ?? 'WARNED',
      score: outcome?.score,
      latencyMs: response.latencyMs,
      summary: response.summary.slice(0, 1000),
      createdAt: deps.now(),
      isDemo: Boolean(outcome?.isDemo || opts.isDemo),
    });
  } catch (err) {
    deps.log('audit write failed', { error: describeError(err) });
  }
  return response;
}
