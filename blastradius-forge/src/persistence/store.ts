import type { AdrRule, Assessment, AssessmentHistoryPoint, FreezeWindow, McpAuditEntry, McpPreflightSummary, Verdict, Waiver } from '../domain/types';
import type { ChainLink } from '../domain/waiver';

export interface AssessmentRow {
  issueKey: string;
  projectKey: string;
  summary: string;
  score: number;
  verdict: Verdict;
  blockers: number;
  evidenceCount: number;
  fixVersions: string[];
  pillarScores: Record<string, number>;
  assessedAt: number;
  trigger: string;
  stale: boolean;
  isDemo: boolean;
}

export interface RegistryEntry {
  pageId: string;
  title: string;
  url: string;
  spaceKey?: string;
  status: string;
  kind: 'adr' | 'postmortem';
  constraintCount: number;
  constraints: { section: string; sentence: string; force: string; concepts: string[] }[];
  indexedAt: number;
  isDemo: boolean;
}

export interface DemoArtifact {
  id: string;
  product: 'jira' | 'confluence' | 'jira-version' | 'confluence-space';
  ref: string;
  label: string;
  url?: string;
  createdAt: number;
}

export interface BriefRecord {
  issueKey: string;
  pageId: string;
  url: string;
  version: number;
  updatedAt: number;
}

export interface LedgerEntry extends ChainLink {
  waiverId: string;
  status: Waiver['status'];
  actor: string;
  createdAt: number;
}

export interface WaiverFilter {
  issueKey?: string;
  status?: Waiver['status'];
  limit?: number;
}

/**
 * Persistence port. `SqlStore` (Forge SQL) is the production implementation;
 * `MemoryStore` backs unit tests, the local preview harness and the MCP simulator.
 */
export interface Store {
  init(): Promise<void>;

  saveAssessment(a: Assessment, isDemo: boolean): Promise<void>;
  latestAssessment(issueKey: string): Promise<Assessment | undefined>;
  history(issueKey: string, limit?: number): Promise<AssessmentHistoryPoint[]>;
  projectRows(projectKey: string, limit?: number): Promise<AssessmentRow[]>;
  issuesCitingPage(pageId: string): Promise<string[]>;
  markStale(issueKeys: string[]): Promise<void>;
  isStale(issueKey: string): Promise<boolean>;

  listFreezeWindows(): Promise<FreezeWindow[]>;
  saveFreezeWindow(fw: FreezeWindow): Promise<void>;
  deleteFreezeWindow(id: string): Promise<void>;

  listAdrRules(): Promise<AdrRule[]>;
  saveAdrRule(rule: AdrRule): Promise<void>;
  deleteAdrRule(id: string): Promise<void>;

  upsertRegistry(entry: RegistryEntry): Promise<void>;
  listRegistry(): Promise<RegistryEntry[]>;
  deleteRegistry(pageId: string): Promise<void>;

  saveWaiver(w: Waiver): Promise<void>;
  getWaiver(id: string): Promise<Waiver | undefined>;
  listWaivers(filter?: WaiverFilter): Promise<Waiver[]>;
  appendLedger(entry: LedgerEntry): Promise<void>;
  ledger(): Promise<LedgerEntry[]>;

  appendAudit(entry: McpAuditEntry): Promise<void>;
  listAudit(opts?: { limit?: number; issueKey?: string }): Promise<McpAuditEntry[]>;
  preflightFor(issueKey: string): Promise<McpPreflightSummary>;

  getSetting<T>(key: string): Promise<T | undefined>;
  setSetting<T>(key: string, value: T): Promise<void>;

  recordDemoArtifact(a: DemoArtifact): Promise<void>;
  listDemoArtifacts(): Promise<DemoArtifact[]>;
  deleteDemoArtifact(id: string): Promise<void>;
  purgeDemoRows(): Promise<{ assessments: number; waivers: number; audit: number; freezes: number; rules: number; registry: number }>;

  getBrief(issueKey: string): Promise<BriefRecord | undefined>;
  saveBrief(b: BriefRecord): Promise<void>;
}

export function preflightFromAudit(entries: McpAuditEntry[], issueKey: string): McpPreflightSummary {
  const calls = entries.filter((e) => e.issueKey === issueKey && (e.tool === 'check_ship_confidence' || e.tool === 'get_blast_radius_graph' || e.tool === 'get_active_adrs_for_scope'));
  if (!calls.length) return { checked: false, callCount: 0 };
  const last = [...calls].sort((a, b) => b.createdAt - a.createdAt)[0]!;
  return { checked: true, lastCheckedAt: last.createdAt, agentName: last.agentName, verdict: last.decision, callCount: calls.length };
}

export function toRow(a: Assessment, isDemo: boolean): AssessmentRow {
  return {
    issueKey: a.issueKey,
    projectKey: a.projectKey,
    summary: a.issueSummary,
    score: a.score,
    verdict: a.verdict,
    blockers: a.blockers.length,
    evidenceCount: a.evidence.filter((e) => e.severity !== 'info').length,
    fixVersions: a.fixVersions,
    pillarScores: Object.fromEntries(a.pillars.map((p) => [p.id, p.score])),
    assessedAt: a.assessedAt,
    trigger: a.trigger,
    stale: false,
    isDemo,
  };
}

/** Pages/incidents an assessment relied on — lets Confluence triggers find affected issues. */
export function referencedPageIds(a: Assessment): string[] {
  return [...new Set(a.graph.nodes.filter((n) => n.id.startsWith('page:')).map((n) => n.id.slice(5)))].sort();
}
