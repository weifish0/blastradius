/** Forge SQL implementation of the Store port (all statements parameterised, one statement per call). */
import type { AdrRule, Assessment, AssessmentHistoryPoint, FreezeWindow, McpAuditEntry, McpPreflightSummary, Severity, Verdict, Waiver } from '../domain/types';
import { MIGRATIONS } from './migrations';
import { preflightFromAudit, referencedPageIds, toRow, type AssessmentRow, type BriefRecord, type DemoArtifact, type LedgerEntry, type RegistryEntry, type Store, type WaiverFilter } from './store';

export interface SqlExecutor {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
  execute(sql: string, params?: unknown[]): Promise<{ affectedRows: number }>;
  migrate(migrations: { name: string; ddl: string }[]): Promise<string[]>;
}

/* eslint-disable @typescript-eslint/no-explicit-any */
type Row = Record<string, any>;
const num = (v: unknown): number => (v === null || v === undefined ? 0 : Number(v));
const optNum = (v: unknown): number | undefined => (v === null || v === undefined ? undefined : Number(v));
const bool = (v: unknown): boolean => v === true || v === 1 || v === '1';
const arr = (v: unknown): string[] => {
  try {
    const p = JSON.parse(String(v ?? '[]'));
    return Array.isArray(p) ? p.map(String) : [];
  } catch {
    return [];
  }
};
const str = (v: unknown): string | undefined => (v === null || v === undefined ? undefined : String(v));

export class SqlStore implements Store {
  private ready?: Promise<void>;

  constructor(private readonly db: SqlExecutor) {}

  init(): Promise<void> {
    this.ready ??= this.db.migrate(MIGRATIONS).then(() => undefined).catch((err) => {
      this.ready = undefined; // allow retry on next call
      throw err;
    });
    return this.ready;
  }

  /* ---------------------------------------------------------------- assessments */

  async saveAssessment(a: Assessment, isDemo: boolean): Promise<void> {
    await this.init();
    const r = toRow(a, isDemo);
    await this.db.execute(
      `INSERT INTO issue_latest (issue_key, project_key, summary, score, verdict, blockers, evidence_count, fix_versions, pillar_scores, assessed_at, trigger_source, stale, is_demo, payload)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
       ON DUPLICATE KEY UPDATE project_key = VALUES(project_key), summary = VALUES(summary), score = VALUES(score), verdict = VALUES(verdict),
         blockers = VALUES(blockers), evidence_count = VALUES(evidence_count), fix_versions = VALUES(fix_versions), pillar_scores = VALUES(pillar_scores),
         assessed_at = VALUES(assessed_at), trigger_source = VALUES(trigger_source), stale = 0, is_demo = VALUES(is_demo), payload = VALUES(payload)`,
      [r.issueKey, r.projectKey, r.summary.slice(0, 500), r.score, r.verdict, r.blockers, r.evidenceCount, JSON.stringify(r.fixVersions), JSON.stringify(r.pillarScores), r.assessedAt, r.trigger, isDemo ? 1 : 0, JSON.stringify(a)],
    );
    await this.db.execute(`INSERT INTO assessment_history (issue_key, score, verdict, blockers, assessed_at, trigger_source, is_demo) VALUES (?, ?, ?, ?, ?, ?, ?)`, [
      a.issueKey,
      a.score,
      a.verdict,
      a.blockers.length,
      a.assessedAt,
      a.trigger,
      isDemo ? 1 : 0,
    ]);
    await this.db.execute(`DELETE FROM assessment_refs WHERE issue_key = ?`, [a.issueKey]);
    for (const pageId of referencedPageIds(a).slice(0, 50)) {
      await this.db.execute(`INSERT INTO assessment_refs (issue_key, page_id) VALUES (?, ?) ON DUPLICATE KEY UPDATE page_id = VALUES(page_id)`, [a.issueKey, pageId]);
    }
  }

  async latestAssessment(issueKey: string): Promise<Assessment | undefined> {
    await this.init();
    const rows = await this.db.query<Row>(`SELECT payload FROM issue_latest WHERE issue_key = ?`, [issueKey]);
    if (!rows[0]) return undefined;
    return JSON.parse(String(rows[0].payload)) as Assessment;
  }

  async history(issueKey: string, limit = 30): Promise<AssessmentHistoryPoint[]> {
    await this.init();
    const lim = Math.trunc(Math.min(200, Math.max(1, limit)));
    const rows = await this.db.query<Row>(
      `SELECT issue_key, score, verdict, blockers, assessed_at, trigger_source FROM assessment_history WHERE issue_key = ? ORDER BY assessed_at DESC LIMIT ${lim}`,
      [issueKey],
    );
    return rows
      .map((r) => ({ issueKey: String(r.issue_key), score: num(r.score), verdict: r.verdict as Verdict, blockers: num(r.blockers), assessedAt: num(r.assessed_at), trigger: r.trigger_source }))
      .reverse();
  }

  async projectRows(projectKey: string, limit = 100): Promise<AssessmentRow[]> {
    await this.init();
    const lim = Math.trunc(Math.min(500, Math.max(1, limit)));
    const rows = await this.db.query<Row>(
      `SELECT issue_key, project_key, summary, score, verdict, blockers, evidence_count, fix_versions, pillar_scores, assessed_at, trigger_source, stale, is_demo
       FROM issue_latest WHERE project_key = ? ORDER BY score ASC, issue_key ASC LIMIT ${lim}`,
      [projectKey],
    );
    return rows.map((r) => ({
      issueKey: String(r.issue_key),
      projectKey: String(r.project_key),
      summary: String(r.summary),
      score: num(r.score),
      verdict: r.verdict as Verdict,
      blockers: num(r.blockers),
      evidenceCount: num(r.evidence_count),
      fixVersions: arr(r.fix_versions),
      pillarScores: JSON.parse(String(r.pillar_scores ?? '{}')) as Record<string, number>,
      assessedAt: num(r.assessed_at),
      trigger: String(r.trigger_source),
      stale: bool(r.stale),
      isDemo: bool(r.is_demo),
    }));
  }

  async issuesCitingPage(pageId: string): Promise<string[]> {
    await this.init();
    const rows = await this.db.query<Row>(`SELECT issue_key FROM assessment_refs WHERE page_id = ? ORDER BY issue_key LIMIT 100`, [pageId]);
    return rows.map((r) => String(r.issue_key));
  }

  async markStale(issueKeys: string[]): Promise<void> {
    await this.init();
    for (const k of issueKeys) await this.db.execute(`UPDATE issue_latest SET stale = 1 WHERE issue_key = ?`, [k]);
  }

  async isStale(issueKey: string): Promise<boolean> {
    await this.init();
    const rows = await this.db.query<Row>(`SELECT stale FROM issue_latest WHERE issue_key = ?`, [issueKey]);
    return rows[0] ? bool(rows[0].stale) : false;
  }

  /* ---------------------------------------------------------------- freeze windows */

  async listFreezeWindows(): Promise<FreezeWindow[]> {
    await this.init();
    const rows = await this.db.query<Row>(`SELECT * FROM freeze_windows ORDER BY starts_at ASC LIMIT 200`);
    return rows.map((r) => ({
      id: String(r.id),
      name: String(r.name),
      startsAt: num(r.starts_at),
      endsAt: num(r.ends_at),
      enforcement: r.enforcement === 'hard' ? 'hard' : 'soft',
      reason: String(r.reason),
      projectKeys: arr(r.project_keys),
      services: arr(r.services),
      createdBy: String(r.created_by),
      createdAt: num(r.created_at),
      isDemo: bool(r.is_demo),
    }));
  }

  async saveFreezeWindow(fw: FreezeWindow): Promise<void> {
    await this.init();
    await this.db.execute(
      `INSERT INTO freeze_windows (id, name, starts_at, ends_at, enforcement, reason, project_keys, services, created_by, created_at, is_demo)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE name = VALUES(name), starts_at = VALUES(starts_at), ends_at = VALUES(ends_at), enforcement = VALUES(enforcement),
         reason = VALUES(reason), project_keys = VALUES(project_keys), services = VALUES(services)`,
      [fw.id, fw.name, fw.startsAt, fw.endsAt, fw.enforcement, fw.reason, JSON.stringify(fw.projectKeys), JSON.stringify(fw.services), fw.createdBy, fw.createdAt, fw.isDemo ? 1 : 0],
    );
  }

  async deleteFreezeWindow(id: string): Promise<void> {
    await this.init();
    await this.db.execute(`DELETE FROM freeze_windows WHERE id = ?`, [id]);
  }

  /* ---------------------------------------------------------------- ADR rules & registry */

  async listAdrRules(): Promise<AdrRule[]> {
    await this.init();
    const rows = await this.db.query<Row>(`SELECT * FROM adr_rules ORDER BY created_at ASC, id ASC LIMIT 200`);
    return rows.map((r) => ({
      id: String(r.id),
      name: String(r.name),
      description: String(r.description),
      protects: arr(r.protects),
      conflictsWith: arr(r.conflicts_with),
      severity: r.severity as Severity,
      enabled: bool(r.enabled),
      source: r.source === 'builtin' ? 'builtin' : 'custom',
      createdAt: num(r.created_at),
      isDemo: bool(r.is_demo),
    }));
  }

  async saveAdrRule(rule: AdrRule): Promise<void> {
    await this.init();
    await this.db.execute(
      `INSERT INTO adr_rules (id, name, description, protects, conflicts_with, severity, enabled, source, created_at, is_demo)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE name = VALUES(name), description = VALUES(description), protects = VALUES(protects),
         conflicts_with = VALUES(conflicts_with), severity = VALUES(severity), enabled = VALUES(enabled)`,
      [rule.id, rule.name, rule.description, JSON.stringify(rule.protects), JSON.stringify(rule.conflictsWith), rule.severity, rule.enabled ? 1 : 0, rule.source, rule.createdAt, rule.isDemo ? 1 : 0],
    );
  }

  async deleteAdrRule(id: string): Promise<void> {
    await this.init();
    await this.db.execute(`DELETE FROM adr_rules WHERE id = ?`, [id]);
  }

  async upsertRegistry(e: RegistryEntry): Promise<void> {
    await this.init();
    await this.db.execute(
      `INSERT INTO adr_registry (page_id, title, url, space_key, status, kind, constraint_count, constraints_json, indexed_at, is_demo)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE title = VALUES(title), url = VALUES(url), space_key = VALUES(space_key), status = VALUES(status), kind = VALUES(kind),
         constraint_count = VALUES(constraint_count), constraints_json = VALUES(constraints_json), indexed_at = VALUES(indexed_at)`,
      [e.pageId, e.title.slice(0, 500), e.url, e.spaceKey ?? null, e.status, e.kind, e.constraintCount, JSON.stringify(e.constraints), e.indexedAt, e.isDemo ? 1 : 0],
    );
  }

  async listRegistry(): Promise<RegistryEntry[]> {
    await this.init();
    const rows = await this.db.query<Row>(`SELECT * FROM adr_registry ORDER BY title ASC LIMIT 300`);
    return rows.map((r) => ({
      pageId: String(r.page_id),
      title: String(r.title),
      url: String(r.url),
      spaceKey: str(r.space_key),
      status: String(r.status),
      kind: r.kind === 'postmortem' ? 'postmortem' : 'adr',
      constraintCount: num(r.constraint_count),
      constraints: JSON.parse(String(r.constraints_json ?? '[]')),
      indexedAt: num(r.indexed_at),
      isDemo: bool(r.is_demo),
    }));
  }

  async deleteRegistry(pageId: string): Promise<void> {
    await this.init();
    await this.db.execute(`DELETE FROM adr_registry WHERE page_id = ?`, [pageId]);
  }

  /* ---------------------------------------------------------------- waivers */

  async saveWaiver(w: Waiver): Promise<void> {
    await this.init();
    await this.db.execute(
      `INSERT INTO waivers (id, issue_key, status, requested_by_type, requester_account_id, requester_agent, approver_account_id, approver_name, self_approved,
         justification, waived_evidence, issue_snapshot_hash, integrity_hash, prev_chain_hash, chain_hash, created_at, decided_at, expires_at, is_demo)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE status = VALUES(status), approver_account_id = VALUES(approver_account_id), approver_name = VALUES(approver_name),
         self_approved = VALUES(self_approved), integrity_hash = VALUES(integrity_hash), prev_chain_hash = VALUES(prev_chain_hash),
         chain_hash = VALUES(chain_hash), decided_at = VALUES(decided_at)`,
      [
        w.id, w.issueKey, w.status, w.requestedByType, w.requesterAccountId, w.requesterAgent ?? null, w.approverAccountId ?? null, w.approverName ?? null,
        w.selfApproved ? 1 : 0, w.justification, JSON.stringify(w.waivedEvidenceIds), w.issueSnapshotHash, w.integrityHash, w.prevChainHash, w.chainHash,
        w.createdAt, w.decidedAt ?? null, w.expiresAt, w.isDemo ? 1 : 0,
      ],
    );
  }

  private toWaiver(r: Row): Waiver {
    return {
      id: String(r.id),
      issueKey: String(r.issue_key),
      status: r.status,
      requestedByType: r.requested_by_type === 'agent' ? 'agent' : 'human',
      requesterAccountId: String(r.requester_account_id),
      requesterAgent: str(r.requester_agent),
      approverAccountId: str(r.approver_account_id),
      approverName: str(r.approver_name),
      selfApproved: bool(r.self_approved),
      justification: String(r.justification),
      waivedEvidenceIds: arr(r.waived_evidence),
      issueSnapshotHash: String(r.issue_snapshot_hash),
      integrityHash: String(r.integrity_hash),
      prevChainHash: String(r.prev_chain_hash),
      chainHash: String(r.chain_hash),
      createdAt: num(r.created_at),
      decidedAt: optNum(r.decided_at),
      expiresAt: num(r.expires_at),
      isDemo: bool(r.is_demo),
    };
  }

  async getWaiver(id: string): Promise<Waiver | undefined> {
    await this.init();
    const rows = await this.db.query<Row>(`SELECT * FROM waivers WHERE id = ?`, [id]);
    return rows[0] ? this.toWaiver(rows[0]) : undefined;
  }

  async listWaivers(filter: WaiverFilter = {}): Promise<Waiver[]> {
    await this.init();
    const where: string[] = [];
    const params: unknown[] = [];
    if (filter.issueKey) {
      where.push('issue_key = ?');
      params.push(filter.issueKey);
    }
    if (filter.status) {
      where.push('status = ?');
      params.push(filter.status);
    }
    const lim = Math.trunc(Math.min(500, Math.max(1, filter.limit ?? 200)));
    const rows = await this.db.query<Row>(`SELECT * FROM waivers ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY created_at DESC LIMIT ${lim}`, params);
    return rows.map((r) => this.toWaiver(r));
  }

  async appendLedger(e: LedgerEntry): Promise<void> {
    await this.init();
    await this.db.execute(
      `INSERT INTO waiver_ledger (id, waiver_id, status, actor, integrity_hash, prev_chain_hash, chain_hash, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [e.id, e.waiverId, e.status, e.actor, e.integrityHash, e.prevChainHash, e.chainHash, e.createdAt],
    );
  }

  async ledger(): Promise<LedgerEntry[]> {
    await this.init();
    const rows = await this.db.query<Row>(`SELECT * FROM waiver_ledger ORDER BY seq ASC LIMIT 5000`);
    return rows.map((r) => ({
      id: String(r.id),
      waiverId: String(r.waiver_id),
      status: r.status,
      actor: String(r.actor),
      integrityHash: String(r.integrity_hash),
      prevChainHash: String(r.prev_chain_hash),
      chainHash: String(r.chain_hash),
      createdAt: num(r.created_at),
    }));
  }

  /* ---------------------------------------------------------------- MCP audit */

  async appendAudit(e: McpAuditEntry): Promise<void> {
    await this.init();
    await this.db.execute(
      `INSERT INTO mcp_audit (id, tool, agent_name, account_id, issue_key, scope, decision, score, latency_ms, summary, created_at, is_demo) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [e.id, e.tool, e.agentName.slice(0, 64), e.accountId, e.issueKey ?? null, e.scope?.slice(0, 250) ?? null, e.decision, e.score ?? null, Math.round(e.latencyMs), e.summary.slice(0, 2000), e.createdAt, e.isDemo ? 1 : 0],
    );
  }

  private toAudit(r: Row): McpAuditEntry {
    return {
      id: String(r.id),
      tool: String(r.tool),
      agentName: String(r.agent_name),
      accountId: String(r.account_id),
      issueKey: str(r.issue_key),
      scope: str(r.scope),
      decision: r.decision,
      score: optNum(r.score),
      latencyMs: num(r.latency_ms),
      summary: String(r.summary),
      createdAt: num(r.created_at),
      isDemo: bool(r.is_demo),
    };
  }

  async listAudit(opts: { limit?: number; issueKey?: string } = {}): Promise<McpAuditEntry[]> {
    await this.init();
    const lim = Math.trunc(Math.min(500, Math.max(1, opts.limit ?? 100)));
    const rows = opts.issueKey
      ? await this.db.query<Row>(`SELECT * FROM mcp_audit WHERE issue_key = ? ORDER BY created_at DESC LIMIT ${lim}`, [opts.issueKey])
      : await this.db.query<Row>(`SELECT * FROM mcp_audit ORDER BY created_at DESC LIMIT ${lim}`);
    return rows.map((r) => this.toAudit(r));
  }

  async preflightFor(issueKey: string): Promise<McpPreflightSummary> {
    return preflightFromAudit(await this.listAudit({ issueKey, limit: 50 }), issueKey);
  }

  /* ---------------------------------------------------------------- settings / demo / briefs */

  async getSetting<T>(key: string): Promise<T | undefined> {
    await this.init();
    const rows = await this.db.query<Row>(`SELECT v FROM app_settings WHERE k = ?`, [key]);
    return rows[0] ? (JSON.parse(String(rows[0].v)) as T) : undefined;
  }

  async setSetting<T>(key: string, value: T): Promise<void> {
    await this.init();
    await this.db.execute(`INSERT INTO app_settings (k, v, updated_at) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE v = VALUES(v), updated_at = VALUES(updated_at)`, [key, JSON.stringify(value), Date.now()]);
  }

  async recordDemoArtifact(a: DemoArtifact): Promise<void> {
    await this.init();
    await this.db.execute(
      `INSERT INTO demo_artifacts (id, product, ref, label, url, created_at) VALUES (?, ?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE ref = VALUES(ref), label = VALUES(label), url = VALUES(url)`,
      [a.id, a.product, a.ref, a.label.slice(0, 500), a.url ?? null, a.createdAt],
    );
  }

  async listDemoArtifacts(): Promise<DemoArtifact[]> {
    await this.init();
    const rows = await this.db.query<Row>(`SELECT * FROM demo_artifacts ORDER BY created_at ASC, id ASC LIMIT 500`);
    return rows.map((r) => ({ id: String(r.id), product: r.product, ref: String(r.ref), label: String(r.label), url: str(r.url), createdAt: num(r.created_at) }));
  }

  async deleteDemoArtifact(id: string): Promise<void> {
    await this.init();
    await this.db.execute(`DELETE FROM demo_artifacts WHERE id = ?`, [id]);
  }

  async purgeDemoRows() {
    await this.init();
    const del = async (sql: string) => (await this.db.execute(sql)).affectedRows;
    const demoIssues = await this.db.query<Row>(`SELECT issue_key FROM issue_latest WHERE is_demo = 1`);
    for (const r of demoIssues) await this.db.execute(`DELETE FROM assessment_refs WHERE issue_key = ?`, [String(r.issue_key)]);
    const assessments = await del(`DELETE FROM issue_latest WHERE is_demo = 1`);
    await del(`DELETE FROM assessment_history WHERE is_demo = 1`);
    return {
      assessments,
      waivers: await del(`DELETE FROM waivers WHERE is_demo = 1`),
      audit: await del(`DELETE FROM mcp_audit WHERE is_demo = 1`),
      freezes: await del(`DELETE FROM freeze_windows WHERE is_demo = 1`),
      rules: await del(`DELETE FROM adr_rules WHERE is_demo = 1`),
      registry: await del(`DELETE FROM adr_registry WHERE is_demo = 1`),
    };
  }

  async getBrief(issueKey: string): Promise<BriefRecord | undefined> {
    await this.init();
    const rows = await this.db.query<Row>(`SELECT * FROM briefs WHERE issue_key = ?`, [issueKey]);
    const r = rows[0];
    return r ? { issueKey: String(r.issue_key), pageId: String(r.page_id), url: String(r.url), version: num(r.version), updatedAt: num(r.updated_at) } : undefined;
  }

  async saveBrief(b: BriefRecord): Promise<void> {
    await this.init();
    await this.db.execute(
      `INSERT INTO briefs (issue_key, page_id, url, version, updated_at) VALUES (?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE page_id = VALUES(page_id), url = VALUES(url), version = VALUES(version), updated_at = VALUES(updated_at)`,
      [b.issueKey, b.pageId, b.url, b.version, b.updatedAt],
    );
  }
}
