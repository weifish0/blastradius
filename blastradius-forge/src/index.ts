/**
 * BlastRadius — Forge function entry points (referenced by manifest.yml `function` modules).
 */
import Resolver from '@forge/resolver';
import { GuardrailError } from './domain/waiver';
import { buildDeps, appId, cloudIdFrom, environmentType, log, store } from './forge/runtime';
import { describeError, HttpError } from './platform/http';
import { ensureBuiltinRules } from './services/adrRegistry';
import { assessIssue } from './services/assessmentService';
import { SETTINGS } from './services/deps';
import { runTool, type ToolName } from './services/mcpTools';
import { uiHandlers, type UiContext } from './services/uiApi';
import { handleConfluencePageChange } from './services/livingAdrs';

/* eslint-disable @typescript-eslint/no-explicit-any */

/* ------------------------------------------------------------------ Custom UI resolver */

const resolver = new Resolver();

function uiContext(context: any): UiContext {
  const ext = context?.extension ?? {};
  return {
    actor: { accountId: String(context?.accountId ?? 'unknown'), channel: 'ui' },
    appId: appId(),
    environmentType: environmentType(),
    moduleKey: context?.moduleKey,
    issueKey: ext.issue?.key,
    projectKey: ext.project?.key ?? ext.issue?.key?.split('-')[0],
    contentId: ext.content?.id ? String(ext.content.id) : undefined,
    localId: context?.localId,
    macroIssueKey: ext.config?.issueKey,
  };
}

for (const [name, handler] of Object.entries(uiHandlers)) {
  resolver.define(name, async ({ payload, context }: { payload: any; context: any }) => {
    const t0 = Date.now();
    try {
      const ctx = uiContext(context);
      const deps = buildDeps('user', { cloudId: context?.cloudId, siteUrl: context?.siteUrl });
      const data = await handler(deps, ctx, payload ?? {});
      log('resolver.ok', { fn: name, ms: Date.now() - t0 });
      return { ok: true, data };
    } catch (err) {
      const code = err instanceof GuardrailError ? err.code : err instanceof HttpError ? `HTTP_${err.status}` : 'INTERNAL';
      log('resolver.error', { fn: name, code, ms: Date.now() - t0, error: describeError(err) });
      return { ok: false, error: { code, message: err instanceof GuardrailError ? err.message : describeError(err) } };
    }
  });
}

export const handler = resolver.getDefinitions();

/* ------------------------------------------------------------------ Rovo actions & rovo:mcp tools */

function actionAccountId(payload: any, context: any): string {
  return String(context?.principal?.accountId ?? context?.accountId ?? payload?.context?.accountId ?? payload?.context?.principal?.accountId ?? 'unknown');
}

function makeAction(tool: ToolName) {
  return async (payload: any, context: any) => {
    const input = { ...(payload ?? {}) };
    delete input.context;
    const cloudId = payload?.context?.cloudId ?? context?.cloudId ?? cloudIdFrom(context?.installContext);
    const deps = buildDeps('user', { cloudId });
    const res = await runTool(deps, { accountId: actionAccountId(payload, context), channel: 'agent', agentName: typeof input.agentName === 'string' ? input.agentName : undefined }, tool, input);
    log('action', { tool, ok: res.ok, decision: res.decision, ms: res.latencyMs });
    // Rovo and MCP clients read the summary first; structured data follows for precise reasoning.
    return res.ok ? { summary: res.summary, decision: res.decision, ...res.data, auditId: res.auditId } : { summary: res.summary, error: res.error, auditId: res.auditId };
  };
}

export const checkShipConfidence = makeAction('check_ship_confidence');
export const getActiveAdrsForScope = makeAction('get_active_adrs_for_scope');
export const getBlastRadiusGraph = makeAction('get_blast_radius_graph');
export const requestRiskWaiver = makeAction('request_risk_waiver');
export const generateReleaseBrief = makeAction('generate_release_brief');
export const getReleaseReadiness = makeAction('get_release_readiness');

/* ------------------------------------------------------------------ Product & lifecycle triggers */

const MAX_TRIGGER_REASSESS = 5;

function idsFromLinkEvent(event: any): string[] {
  const l = event?.issueLink ?? event?.issuelink ?? {};
  return [l.sourceIssueId, l.destinationIssueId, event?.sourceIssueId, event?.destinationIssueId].filter(Boolean).map(String);
}

/** Jira issue updated / link created / link deleted → refresh tracked issues' cached readiness. */
export async function onJiraEvent(event: any, context: any): Promise<void> {
  const deps = buildDeps('app', { cloudId: cloudIdFrom(context?.installContext) });
  const candidates = new Set<string>();
  if (event?.issue?.key) candidates.add(String(event.issue.key));
  const ids = idsFromLinkEvent(event);
  for (const id of ids) {
    try {
      const res = await deps.jira.request(`/rest/api/3/issue/${encodeURIComponent(id)}?fields=summary`);
      if (res.ok) candidates.add(String(((await res.json()) as { key: string }).key));
    } catch {
      /* ignore */
    }
  }
  let refreshed = 0;
  for (const key of candidates) {
    if (refreshed >= MAX_TRIGGER_REASSESS) break;
    // Only re-evaluate issues BlastRadius already tracks — keeps the app quiet and cheap on large sites.
    if (!(await store.latestAssessment(key))) continue;
    try {
      const r = await assessIssue(deps, key, { trigger: 'jira-event' });
      refreshed++;
      log('trigger.jira.reassessed', { key, score: r.assessment.score, verdict: r.assessment.verdict, event: event?.eventType });
    } catch (err) {
      log('trigger.jira.error', { key, error: describeError(err) });
    }
  }
}

/** Confluence page created/updated → re-index Living ADRs/postmortems and refresh issues citing the page. */
export async function onConfluenceEvent(event: any, context: any): Promise<void> {
  const pageId = event?.content?.id ? String(event.content.id) : undefined;
  if (!pageId || event?.content?.type === 'blogpost') return;
  const deps = buildDeps('app', { cloudId: cloudIdFrom(context?.installContext) });
  try {
    const r = await handleConfluencePageChange(deps, { id: pageId, title: event?.content?.title }, { maxReassess: MAX_TRIGGER_REASSESS });
    if (r.skipped) return;
    log('trigger.confluence.indexed', { pageId, kind: r.kind ?? 'none', affected: r.affected.length, reassessed: r.reassessed.length });
    for (const f of r.failures) log('trigger.confluence.reassess.error', { key: f.issueKey, error: f.error });
  } catch (err) {
    log('trigger.confluence.error', { pageId, error: describeError(err) });
  }
}

/** Install / major upgrade → run Forge SQL migrations and seed built-in policy rules. */
export async function onLifecycle(event: any, context: any): Promise<void> {
  const deps = buildDeps('app', { cloudId: cloudIdFrom(context?.installContext) });
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      await store.init();
      await ensureBuiltinRules(deps);
      log('lifecycle.ready', { event: event?.eventType, attempt });
      return;
    } catch (err) {
      log('lifecycle.retry', { attempt, error: describeError(err) });
      await new Promise((r) => setTimeout(r, 2000 * attempt));
    }
  }
}

/* ------------------------------------------------------------------ Teamwork Graph connector */

export async function twgValidateConnection(): Promise<{ success: true; message: string }> {
  // Read-only, idempotent and cheap: BlastRadius writes only its own derived documents.
  return { success: true, message: 'BlastRadius will publish ship-confidence assessments as documents.' };
}

export async function twgOnConnectionChange(event: any): Promise<void> {
  const connectionId = event?.connectionId ?? event?.connection?.id ?? event?.payload?.connectionId;
  const action = String(event?.action ?? event?.changeType ?? event?.eventType ?? event?.type ?? '').toUpperCase();
  if (!connectionId) {
    log('twg.connection.unknown', { keys: Object.keys(event ?? {}) });
    return;
  }
  if (action.includes('DELETE')) {
    await store.setSetting(SETTINGS.twgConnection, null);
    log('twg.connection.deleted', {});
  } else {
    await store.setSetting(SETTINGS.twgConnection, { connectionId: String(connectionId), at: Date.now() });
    log('twg.connection.saved', { action });
  }
}
