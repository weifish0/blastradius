/**
 * Custom UI resolver API — transport-agnostic. Forge wires these to `@forge/resolver`; the local preview
 * harness wires the very same handlers to an HTTP endpoint backed by an in-memory Atlassian site.
 */
import { assertIssueKey } from '../adapters/jira';
import { CONCEPTS } from '../domain/lexicon';
import { sha256 } from '../domain/hash';
import type { Actor, AdrRule, FreezeWindow, Severity } from '../domain/types';
import { GuardrailError } from '../domain/waiver';
import { ensureBuiltinRules, reindexAll } from './adrRegistry';
import { assessIssue, getOrAssess } from './assessmentService';
import { publishBrief } from './briefService';
import { listProjectVersions } from './contextCollector';
import { DEMO_STEPS, STEP_LABELS, cleanupDemo, getDemoState, runDemoStep, type DemoStep } from './demoSeeder';
import { SETTINGS, type Deps } from './deps';
import { runTool, TOOL_SPECS, type ToolName } from './mcpTools';
import { isProjectAdmin, requireProjectAdmin } from './permissions';
import { batchScan, readinessForProject } from './readinessBoard';
import { decide, listWaiversWithValidity, requestWaiver } from './waiverService';

export interface UiContext {
  actor: Actor;
  appId?: string;
  environmentType?: string;
  moduleKey?: string;
  issueKey?: string;
  projectKey?: string;
  contentId?: string;
  localId?: string;
  macroIssueKey?: string;
}

/* eslint-disable @typescript-eslint/no-explicit-any */
type P = Record<string, any>;
export type UiHandler = (deps: Deps, ctx: UiContext, payload: P) => Promise<unknown>;

const SEVERITIES: Severity[] = ['critical', 'high', 'medium', 'low', 'info'];
const PROJECT_KEY_RE = /^[A-Z][A-Z0-9_]{0,19}$/;

function projectKeyOf(ctx: UiContext, payload: P): string {
  const k = String(payload.projectKey ?? ctx.projectKey ?? '').toUpperCase();
  if (!PROJECT_KEY_RE.test(k)) throw new GuardrailError('A valid Jira project key is required.', 'INVALID_INPUT');
  return k;
}

function issueKeyOf(ctx: UiContext, payload: P): string {
  return assertIssueKey(payload.issueKey ?? ctx.issueKey);
}

function cleanList(v: unknown, max = 20): string[] {
  const raw = Array.isArray(v) ? v : typeof v === 'string' ? v.split(',') : [];
  return [...new Set(raw.map((x) => String(x).trim().toLowerCase()).filter((x) => x && x.length <= 60))].slice(0, max);
}

export function mcpSetup(appId: string | undefined) {
  const url = appId ? `https://mcp.atlassian.com/forge/${appId}` : 'https://mcp.atlassian.com/forge/<your-app-id>';
  return {
    url,
    claudeCode: `claude mcp add --transport http blastradius ${url}`,
    cursor: JSON.stringify({ mcpServers: { blastradius: { url } } }, null, 2),
    vscode: JSON.stringify({ servers: { blastradius: { type: 'http', url } } }, null, 2),
    adminNote: 'A site or org admin must enable external MCP access for BlastRadius in Atlassian Administration → Apps → Sites → Connected apps.',
    tools: TOOL_SPECS.map((t) => ({ name: t.name, title: t.title, verb: t.actionVerb, description: t.description, inputs: Object.entries(t.inputs).map(([k, v]) => ({ name: k, ...v })) })),
  };
}

export const uiHandlers: Record<string, UiHandler> = {
  async bootstrap(deps, ctx) {
    await ensureBuiltinRules(deps);
    const projectKey = ctx.projectKey ?? ctx.issueKey?.split('-')[0];
    const [demo, twgConnection, twgLast, admin] = await Promise.all([
      getDemoState(deps),
      deps.store.getSetting(SETTINGS.twgConnection),
      deps.store.getSetting(SETTINGS.twgLastPublish),
      isProjectAdmin(deps, projectKey).catch(() => false),
    ]);
    return {
      accountId: ctx.actor.accountId,
      moduleKey: ctx.moduleKey,
      issueKey: ctx.issueKey,
      projectKey: ctx.projectKey,
      environmentType: ctx.environmentType,
      isAdmin: admin,
      demo: { status: demo.status, projectKey: demo.projectKey, targetKey: demo.issues.target?.key },
      teamworkGraph: { connectorConfigured: Boolean(twgConnection), lastPublish: twgLast ?? null },
    };
  },

  /* ------------------------------------------------------------ issue panel */
  async 'assessment.get'(deps, ctx, p) {
    const key = issueKeyOf(ctx, p);
    const maxAge = Math.min(24 * 60, Math.max(0, Number(p.maxAgeMinutes ?? 10))) * 60_000;
    const { assessment, cached } = await getOrAssess(deps, key, maxAge, 'panel-load');
    const [history, waivers, audit] = await Promise.all([deps.store.history(key, 20), listWaiversWithValidity(deps, key, assessment.issueSnapshotHash), deps.store.listAudit({ issueKey: key, limit: 10 })]);
    return { assessment, cached, history, waivers: waivers.waivers, chain: waivers.chain, audit, brief: (await deps.store.getBrief(key)) ?? null };
  },
  async 'assessment.scan'(deps, ctx, p) {
    const key = issueKeyOf(ctx, p);
    const r = await assessIssue(deps, key, { trigger: 'manual' });
    const [history, waivers, audit] = await Promise.all([deps.store.history(key, 20), listWaiversWithValidity(deps, key, r.assessment.issueSnapshotHash), deps.store.listAudit({ issueKey: key, limit: 10 })]);
    return { assessment: r.assessment, cached: false, history, waivers: waivers.waivers, chain: waivers.chain, audit, twg: r.twg ?? null, brief: (await deps.store.getBrief(key)) ?? null };
  },

  /* ------------------------------------------------------------ waivers */
  async 'waiver.request'(deps, ctx, p) {
    const key = issueKeyOf(ctx, p);
    if (p.approveNow === true) {
      await requireProjectAdmin(deps, key.split('-')[0], 'approve risk waivers immediately');
    }
    const ids = Array.isArray(p.evidenceIds) ? p.evidenceIds.map(String) : [];
    const { waiver } = await requestWaiver(deps, ctx.actor, {
      issueKey: key,
      evidenceIds: ids,
      justification: String(p.justification ?? ''),
      expiresInHours: Number(p.expiresInHours ?? 48),
      approveImmediately: p.approveNow === true,
    });
    return { waiver };
  },
  async 'waiver.decide'(deps, ctx, p) {
    const decision = String(p.decision);
    if (!['APPROVED', 'REJECTED', 'REVOKED'].includes(decision)) throw new GuardrailError('Unknown decision.', 'INVALID_INPUT');
    const existing = await deps.store.getWaiver(String(p.waiverId ?? ''));
    if (!existing) throw new GuardrailError('Waiver not found.', 'NOT_FOUND');
    await requireProjectAdmin(deps, existing.issueKey.split('-')[0], 'approve, reject or revoke risk waivers');
    const waiver = await decide(deps, ctx.actor, existing.id, decision as 'APPROVED');
    return { waiver };
  },
  async 'waiver.list'(deps, ctx, p) {
    const key = p.issueKey || ctx.issueKey ? issueKeyOf(ctx, p) : undefined;
    const snapshotHash = key ? (await deps.store.latestAssessment(key))?.issueSnapshotHash : undefined;
    const [list, canDecide] = await Promise.all([listWaiversWithValidity(deps, key, snapshotHash), isProjectAdmin(deps, key?.split('-')[0] ?? ctx.projectKey).catch(() => false)]);
    return { ...list, canDecide };
  },

  /* ------------------------------------------------------------ brief */
  async 'brief.publish'(deps, ctx, p) {
    return publishBrief(deps, ctx.actor, issueKeyOf(ctx, p));
  },

  /* ------------------------------------------------------------ readiness board */
  async 'board.get'(deps, ctx, p) {
    const projectKey = projectKeyOf(ctx, p);
    const fixVersion = typeof p.fixVersion === 'string' && p.fixVersion.trim() ? p.fixVersion.trim().slice(0, 120) : undefined;
    const [board, versions] = await Promise.all([readinessForProject(deps, projectKey, fixVersion), listProjectVersions(deps, projectKey).catch(() => [])]);
    return { ...board, versions };
  },
  async 'board.scan'(deps, _ctx, p) {
    const keys = (Array.isArray(p.issueKeys) ? p.issueKeys : []).map((k: unknown) => assertIssueKey(k));
    return batchScan(deps, keys);
  },
  async 'graph.get'(deps, ctx, p) {
    const key = issueKeyOf(ctx, p);
    const { assessment, cached } = await getOrAssess(deps, key, 30 * 60_000, 'manual');
    return { assessment, cached };
  },

  /* ------------------------------------------------------------ Living ADRs & freezes */
  async 'adr.overview'(deps) {
    await ensureBuiltinRules(deps);
    const [registry, rules, freezes] = await Promise.all([deps.store.listRegistry(), deps.store.listAdrRules(), deps.store.listFreezeWindows()]);
    return { registry, rules, freezes, concepts: CONCEPTS.map((c) => ({ id: c.id, label: c.label, conflictsWith: c.conflictsWith })), now: deps.now() };
  },
  async 'adr.reindex'(deps) {
    return reindexAll(deps);
  },
  async 'adr.rule.save'(deps, ctx, p) {
    await requireProjectAdmin(deps, ctx.projectKey, 'manage policy rules');
    const r = p.rule ?? {};
    const name = String(r.name ?? '').trim();
    if (name.length < 3 || name.length > 120) throw new GuardrailError('Rule name must be 3–120 characters.', 'INVALID_INPUT');
    const conflictsWith = cleanList(r.conflictsWith);
    if (!conflictsWith.length) throw new GuardrailError('Add at least one concept or keyword that violates the rule.', 'INVALID_INPUT');
    const severity: Severity = SEVERITIES.includes(r.severity) ? r.severity : 'high';
    const existing = r.id ? (await deps.store.listAdrRules()).find((x) => x.id === r.id) : undefined;
    const rule: AdrRule = {
      id: existing?.id ?? deps.newId('rule'),
      name,
      description: String(r.description ?? '').trim().slice(0, 500) || name,
      protects: cleanList(r.protects),
      conflictsWith,
      severity,
      enabled: r.enabled !== false,
      source: existing?.source ?? 'custom',
      createdAt: existing?.createdAt ?? deps.now(),
      isDemo: existing?.isDemo ?? false,
    };
    await deps.store.saveAdrRule(rule);
    return { rule };
  },
  async 'adr.rule.delete'(deps, ctx, p) {
    await requireProjectAdmin(deps, ctx.projectKey, 'manage policy rules');
    const id = String(p.id ?? '');
    const rule = (await deps.store.listAdrRules()).find((r) => r.id === id);
    if (!rule) throw new GuardrailError('Rule not found.', 'NOT_FOUND');
    if (rule.source === 'builtin') throw new GuardrailError('Built-in rules can be disabled but not deleted.', 'FORBIDDEN');
    await deps.store.deleteAdrRule(id);
    return { deleted: id };
  },
  async 'freeze.save'(deps, ctx, p) {
    await requireProjectAdmin(deps, ctx.projectKey, 'manage change-freeze windows');
    const f = p.freeze ?? {};
    const name = String(f.name ?? '').trim();
    const startsAt = Number(f.startsAt);
    const endsAt = Number(f.endsAt);
    if (name.length < 3 || name.length > 120) throw new GuardrailError('Freeze name must be 3–120 characters.', 'INVALID_INPUT');
    if (!Number.isFinite(startsAt) || !Number.isFinite(endsAt) || endsAt <= startsAt) throw new GuardrailError('The freeze must end after it starts.', 'INVALID_INPUT');
    if (endsAt - startsAt > 120 * 86_400_000) throw new GuardrailError('Freeze windows can last at most 120 days.', 'INVALID_INPUT');
    const fw: FreezeWindow = {
      id: typeof f.id === 'string' && f.id ? f.id.slice(0, 64) : deps.newId('frz'),
      name,
      startsAt,
      endsAt,
      enforcement: f.enforcement === 'soft' ? 'soft' : 'hard',
      reason: String(f.reason ?? '').trim().slice(0, 500) || 'Change freeze',
      projectKeys: cleanList(f.projectKeys).map((k) => k.toUpperCase()).filter((k) => PROJECT_KEY_RE.test(k)),
      services: cleanList(f.services),
      createdBy: ctx.actor.accountId,
      createdAt: deps.now(),
      isDemo: false,
    };
    await deps.store.saveFreezeWindow(fw);
    return { freeze: fw };
  },
  async 'freeze.delete'(deps, ctx, p) {
    await requireProjectAdmin(deps, ctx.projectKey, 'manage change-freeze windows');
    await deps.store.deleteFreezeWindow(String(p.id ?? ''));
    return { deleted: p.id };
  },

  /* ------------------------------------------------------------ MCP control & audit */
  async 'mcp.overview'(deps, ctx, p) {
    const audit = await deps.store.listAudit({ limit: Math.min(200, Number(p.limit ?? 100)) });
    const byAgent = new Map<string, number>();
    for (const a of audit) byAgent.set(a.agentName, (byAgent.get(a.agentName) ?? 0) + 1);
    const latencies = audit.map((a) => a.latencyMs).sort((a, b) => a - b);
    return {
      audit,
      stats: {
        total: audit.length,
        allowed: audit.filter((a) => a.decision === 'ALLOWED').length,
        warned: audit.filter((a) => a.decision === 'WARNED').length,
        blocked: audit.filter((a) => a.decision === 'BLOCKED').length,
        p50: latencies.length ? latencies[Math.floor(latencies.length / 2)] : null,
        agents: [...byAgent.entries()].map(([name, calls]) => ({ name, calls })).sort((a, b) => b.calls - a.calls),
      },
      setup: mcpSetup(ctx.appId),
    };
  },
  /** Lets judges exercise the exact MCP tool code path from the UI when no external client is connected. */
  async 'mcp.tryTool'(deps, ctx, p) {
    const tool = String(p.tool) as ToolName;
    if (!TOOL_SPECS.some((t) => t.name === tool)) throw new GuardrailError('Unknown tool.', 'INVALID_INPUT');
    const input = typeof p.input === 'object' && p.input ? (p.input as Record<string, unknown>) : {};
    return runTool(deps, { ...ctx.actor, channel: 'agent', agentName: 'console-simulator' }, tool, { ...input, agentName: 'console-simulator' });
  },

  /* ------------------------------------------------------------ Judge demo mode */
  async 'demo.state'(deps) {
    const state = await getDemoState(deps);
    const artifacts = await deps.store.listDemoArtifacts();
    return { state, artifacts, steps: DEMO_STEPS.map((s) => ({ id: s, label: STEP_LABELS[s], done: state.completed.includes(s) })) };
  },
  async 'demo.step'(deps, ctx, p) {
    const step = String(p.step) as DemoStep;
    if (!DEMO_STEPS.includes(step)) throw new GuardrailError('Unknown demo step.', 'INVALID_INPUT');
    const projectKey = projectKeyOf(ctx, p);
    await requireProjectAdmin(deps, projectKey, 'seed the judge demo scenario');
    const state = await runDemoStep(deps, ctx.actor, projectKey, step);
    return { state, steps: DEMO_STEPS.map((s) => ({ id: s, label: STEP_LABELS[s], done: state.completed.includes(s) })) };
  },
  async 'demo.cleanup'(deps, ctx) {
    const state = await getDemoState(deps);
    await requireProjectAdmin(deps, state.projectKey ?? ctx.projectKey, 'clean up the judge demo scenario');
    return cleanupDemo(deps);
  },

  /* ------------------------------------------------------------ Confluence macro */
  async 'macro.resolve'(deps, ctx, p) {
    const contentId = String(p.contentId ?? ctx.contentId ?? '');
    const localId = String(p.localId ?? ctx.localId ?? 'default');
    let issueKey: string | undefined = ctx.macroIssueKey;
    if (!issueKey && contentId) issueKey = (await deps.store.getSetting<string>(SETTINGS.macroBinding(contentId, localId))) ?? undefined;
    if (!issueKey && typeof p.pageTitle === 'string') issueKey = p.pageTitle.match(/\b[A-Z][A-Z0-9_]{0,19}-\d+\b/)?.[0];
    if (!issueKey) return { bound: false };
    const { assessment, cached } = await getOrAssess(deps, assertIssueKey(issueKey), 15 * 60_000, 'macro');
    return { bound: true, issueKey, assessment, cached, history: await deps.store.history(assessment.issueKey, 12) };
  },
  async 'macro.bind'(deps, ctx, p) {
    const contentId = String(p.contentId ?? ctx.contentId ?? '');
    const localId = String(p.localId ?? ctx.localId ?? 'default');
    if (!contentId) throw new GuardrailError('Macro location unknown.', 'INVALID_INPUT');
    const key = assertIssueKey(p.issueKey);
    await deps.store.setSetting(SETTINGS.macroBinding(contentId, localId), key);
    return { bound: true, issueKey: key };
  },
};

/** Stable short fingerprint of a payload for logs (never log raw user content). */
export function payloadFingerprint(p: unknown): string {
  return sha256(JSON.stringify(p ?? null)).slice(0, 10);
}
