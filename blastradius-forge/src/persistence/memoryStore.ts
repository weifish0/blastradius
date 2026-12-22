import type { AdrRule, Assessment, AssessmentHistoryPoint, FreezeWindow, McpAuditEntry, McpPreflightSummary, Waiver } from '../domain/types';
import { preflightFromAudit, referencedPageIds, toRow, type AssessmentRow, type BriefRecord, type DemoArtifact, type LedgerEntry, type RegistryEntry, type Store, type WaiverFilter } from './store';

const clone = <T>(v: T): T => (v === undefined ? v : (JSON.parse(JSON.stringify(v)) as T));

/** In-memory Store used by tests, the local preview harness and the MCP simulator. */
export class MemoryStore implements Store {
  latest = new Map<string, { a: Assessment; row: AssessmentRow; refs: string[] }>();
  historyRows: (AssessmentHistoryPoint & { isDemo: boolean })[] = [];
  freezes = new Map<string, FreezeWindow>();
  rules = new Map<string, AdrRule>();
  registry = new Map<string, RegistryEntry>();
  waivers = new Map<string, Waiver>();
  ledgerRows: LedgerEntry[] = [];
  audit: McpAuditEntry[] = [];
  settings = new Map<string, unknown>();
  demo = new Map<string, DemoArtifact>();
  briefs = new Map<string, BriefRecord>();

  async init(): Promise<void> {}

  async saveAssessment(a: Assessment, isDemo: boolean): Promise<void> {
    this.latest.set(a.issueKey, { a: clone(a), row: toRow(a, isDemo), refs: referencedPageIds(a) });
    this.historyRows.push({ issueKey: a.issueKey, score: a.score, verdict: a.verdict, blockers: a.blockers.length, assessedAt: a.assessedAt, trigger: a.trigger, isDemo });
  }
  async latestAssessment(issueKey: string) {
    return clone(this.latest.get(issueKey)?.a);
  }
  async history(issueKey: string, limit = 30) {
    return this.historyRows
      .filter((h) => h.issueKey === issueKey)
      .sort((a, b) => a.assessedAt - b.assessedAt)
      .slice(-limit)
      .map(({ isDemo: _d, ...h }) => h);
  }
  async projectRows(projectKey: string, limit = 100) {
    return [...this.latest.values()]
      .filter((v) => v.row.projectKey === projectKey)
      .map((v) => clone(v.row))
      .sort((a, b) => a.score - b.score || a.issueKey.localeCompare(b.issueKey))
      .slice(0, limit);
  }
  async issuesCitingPage(pageId: string) {
    return [...this.latest.values()].filter((v) => v.refs.includes(pageId)).map((v) => v.a.issueKey).sort();
  }
  async markStale(keys: string[]) {
    for (const k of keys) {
      const v = this.latest.get(k);
      if (v) v.row.stale = true;
    }
  }

  async isStale(issueKey: string) {
    return Boolean(this.latest.get(issueKey)?.row.stale);
  }

  async listFreezeWindows() {
    return [...this.freezes.values()].map(clone).sort((a, b) => a.startsAt - b.startsAt);
  }
  async saveFreezeWindow(fw: FreezeWindow) {
    this.freezes.set(fw.id, clone(fw));
  }
  async deleteFreezeWindow(id: string) {
    this.freezes.delete(id);
  }

  async listAdrRules() {
    return [...this.rules.values()].map(clone).sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
  }
  async saveAdrRule(rule: AdrRule) {
    this.rules.set(rule.id, clone(rule));
  }
  async deleteAdrRule(id: string) {
    this.rules.delete(id);
  }

  async upsertRegistry(entry: RegistryEntry) {
    this.registry.set(entry.pageId, clone(entry));
  }
  async listRegistry() {
    return [...this.registry.values()].map(clone).sort((a, b) => a.title.localeCompare(b.title));
  }
  async deleteRegistry(pageId: string) {
    this.registry.delete(pageId);
  }

  async saveWaiver(w: Waiver) {
    this.waivers.set(w.id, clone(w));
  }
  async getWaiver(id: string) {
    return clone(this.waivers.get(id));
  }
  async listWaivers(filter: WaiverFilter = {}) {
    return [...this.waivers.values()]
      .filter((w) => (!filter.issueKey || w.issueKey === filter.issueKey) && (!filter.status || w.status === filter.status))
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, filter.limit ?? 200)
      .map(clone);
  }
  async appendLedger(entry: LedgerEntry) {
    this.ledgerRows.push(clone(entry));
  }
  async ledger() {
    return this.ledgerRows.map(clone);
  }

  async appendAudit(entry: McpAuditEntry) {
    this.audit.push(clone(entry));
  }
  async listAudit(opts: { limit?: number; issueKey?: string } = {}) {
    return this.audit
      .filter((e) => !opts.issueKey || e.issueKey === opts.issueKey)
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, opts.limit ?? 100)
      .map(clone);
  }
  async preflightFor(issueKey: string): Promise<McpPreflightSummary> {
    return preflightFromAudit(this.audit, issueKey);
  }

  async getSetting<T>(key: string) {
    return clone(this.settings.get(key) as T | undefined);
  }
  async setSetting<T>(key: string, value: T) {
    this.settings.set(key, clone(value));
  }

  async recordDemoArtifact(a: DemoArtifact) {
    this.demo.set(a.id, clone(a));
  }
  async listDemoArtifacts() {
    return [...this.demo.values()].map(clone).sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
  }
  async deleteDemoArtifact(id: string) {
    this.demo.delete(id);
  }
  async purgeDemoRows() {
    const count = <T>(m: Map<string, T>, pred: (v: T) => boolean) => {
      let n = 0;
      for (const [k, v] of [...m.entries()]) if (pred(v)) {
        m.delete(k);
        n++;
      }
      return n;
    };
    const assessments = count(this.latest, (v) => v.row.isDemo);
    this.historyRows = this.historyRows.filter((h) => !h.isDemo);
    const waivers = count(this.waivers, (w) => w.isDemo);
    const before = this.audit.length;
    this.audit = this.audit.filter((e) => !e.isDemo);
    return {
      assessments,
      waivers,
      audit: before - this.audit.length,
      freezes: count(this.freezes, (f) => f.isDemo),
      rules: count(this.rules, (r) => r.isDemo),
      registry: count(this.registry, (r) => r.isDemo),
    };
  }

  async getBrief(issueKey: string) {
    return clone(this.briefs.get(issueKey));
  }
  async saveBrief(b: BriefRecord) {
    this.briefs.set(b.issueKey, clone(b));
  }
}
