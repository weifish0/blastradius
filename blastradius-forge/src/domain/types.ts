/**
 * BlastRadius core domain model.
 *
 * Everything in `src/domain` is pure, deterministic and free of Forge imports so it
 * can be unit-tested, replayed by the MCP simulator and rendered by the local preview.
 */

export type Product = 'jira' | 'confluence' | 'jsm' | 'goals' | 'teamwork-graph' | 'mcp' | 'blastradius';

export type Severity = 'critical' | 'high' | 'medium' | 'low' | 'info';

export type Verdict = 'SAFE_TO_SHIP' | 'SHIP_WITH_CAUTION' | 'BLOCKED';

export type PillarId = 'incidents' | 'adr' | 'dependencies' | 'postmortems' | 'governance';

export type SourceState = 'ok' | 'degraded' | 'unavailable' | 'skipped';

export interface PersonRef {
  accountId: string;
  displayName: string;
}

export interface VersionRef {
  id: string;
  name: string;
  released: boolean;
  releaseDate?: string;
}

/** Compact view of a Jira work item used everywhere outside the target issue. */
export interface IssueRef {
  key: string;
  id: string;
  summary: string;
  status: string;
  statusCategory: 'new' | 'indeterminate' | 'done' | 'unknown';
  priority?: string;
  issueType: string;
  labels: string[];
  components: string[];
  assignee?: PersonRef;
  url: string;
}

export interface IssueSnapshot extends IssueRef {
  description: string;
  projectKey: string;
  projectName?: string;
  reporter?: PersonRef;
  fixVersions: VersionRef[];
  parent?: IssueRef;
  created?: string;
  updated?: string;
  dueDate?: string;
}

export type LinkDirection = 'inward' | 'outward';

export interface IssueLinkRef {
  /** Link type name, e.g. "Blocks", "Relates", "Cloners". */
  type: string;
  /** Human phrase from the perspective of the source issue, e.g. "is blocked by". */
  phrase: string;
  direction: LinkDirection;
  issue: IssueRef;
}

export type DocKind = 'adr' | 'postmortem' | 'runbook' | 'brief' | 'other';

export interface ConfluencePageRef {
  id: string;
  title: string;
  url: string;
  spaceKey?: string;
  labels: string[];
  /** Plain text body (storage format stripped), truncated to a safe length. */
  body: string;
  /** Section headings in document order, used for citations. */
  sections?: PageSection[];
  lastModified?: string;
  kind: DocKind;
  /** How BlastRadius discovered the page. */
  discoveredVia: 'remote-link' | 'cql-search' | 'registry' | 'teamwork-graph';
}

export interface PageSection {
  heading: string;
  text: string;
}

export interface IncidentRef {
  key: string;
  summary: string;
  priority: string;
  status: string;
  source: 'jsm' | 'jira';
  labels: string[];
  components: string[];
  url: string;
  created?: string;
}

export interface FreezeWindow {
  id: string;
  name: string;
  startsAt: number;
  endsAt: number;
  /** hard = blocks shipping, soft = requires caution. */
  enforcement: 'hard' | 'soft';
  reason: string;
  /** Empty arrays mean "applies to everything". */
  projectKeys: string[];
  services: string[];
  createdBy: string;
  createdAt: number;
  isDemo: boolean;
}

export interface AdrRule {
  id: string;
  name: string;
  description: string;
  /** Concept ids from the lexicon (or free keywords) the rule protects. */
  protects: string[];
  /** Concept ids / keywords that violate the rule when proposed by a change. */
  conflictsWith: string[];
  severity: Severity;
  enabled: boolean;
  source: 'builtin' | 'custom';
  createdAt: number;
  isDemo: boolean;
}

export interface TeamRef {
  id: string;
  name: string;
}

export interface GoalRef {
  id: string;
  name: string;
  url?: string;
  status?: string;
}

export interface TeamworkGraphContext {
  state: SourceState;
  detail: string;
  teams: TeamRef[];
  goals: GoalRef[];
  /** Work items related through the graph that REST links did not reveal. */
  relatedWorkItems: { id: string; key?: string; title: string; relation: string }[];
  adrContributors: { pageId: string; people: PersonRef[] }[];
}

export interface SourceStatus {
  source: string;
  product: Product;
  state: SourceState;
  detail: string;
  latencyMs: number;
}

export interface McpPreflightSummary {
  checked: boolean;
  lastCheckedAt?: number;
  agentName?: string;
  verdict?: McpDecision;
  callCount: number;
}

export interface Waiver {
  id: string;
  issueKey: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'REVOKED';
  requestedByType: 'human' | 'agent';
  requesterAccountId: string;
  requesterAgent?: string;
  approverAccountId?: string;
  approverName?: string;
  selfApproved: boolean;
  justification: string;
  waivedEvidenceIds: string[];
  issueSnapshotHash: string;
  integrityHash: string;
  prevChainHash: string;
  chainHash: string;
  createdAt: number;
  decidedAt?: number;
  expiresAt: number;
  isDemo: boolean;
}

export interface ChangeContext {
  issue: IssueSnapshot;
  links: IssueLinkRef[];
  children: IssueRef[];
  /** Multi-hop downstream/upstream dependency graph discovered by traversal. */
  dependencyGraph: DependencyGraph;
  linkedPages: ConfluencePageRef[];
  adrPages: ConfluencePageRef[];
  postmortemPages: ConfluencePageRef[];
  incidents: IncidentRef[];
  freezeWindows: FreezeWindow[];
  adrRules: AdrRule[];
  waivers: Waiver[];
  preflight: McpPreflightSummary;
  teamworkGraph: TeamworkGraphContext;
  /** Free text proposed by an AI agent (plannedChange) — scored together with the issue. */
  proposedChange?: string;
  sources: SourceStatus[];
  collectedAt: number;
  siteUrl: string;
}

export interface DependencyEdge {
  from: string;
  to: string;
  /** "blocks" means `from` blocks `to`. */
  relation: 'blocks' | 'relates' | 'parent' | 'child' | 'duplicates' | 'clones' | 'other';
  phrase: string;
}

export interface DependencyGraph {
  root: string;
  issues: Record<string, IssueRef>;
  edges: DependencyEdge[];
  truncated: boolean;
}

export interface Evidence {
  /** Stable fingerprint — waivers reference these ids. */
  id: string;
  pillar: PillarId;
  severity: Severity;
  title: string;
  detail: string;
  /** Exact quoted text supporting the finding. */
  snippet?: string;
  citation?: string;
  source: Product;
  url?: string;
  nodeId?: string;
  /** Blocking evidence forces a BLOCKED verdict unless waived. */
  blocking: boolean;
  waived?: boolean;
  waiverId?: string;
  /** Points deducted from the pillar (after waiver adjustment). */
  deduction: number;
}

export interface PillarScore {
  id: PillarId;
  label: string;
  weight: number;
  score: number;
  summary: string;
  evidence: Evidence[];
}

export type NodeKind =
  | 'change'
  | 'issue'
  | 'epic'
  | 'incident'
  | 'adr'
  | 'postmortem'
  | 'runbook'
  | 'doc'
  | 'team'
  | 'goal'
  | 'person'
  | 'freeze'
  | 'release'
  | 'service'
  | 'agent';

export interface GraphNode {
  id: string;
  label: string;
  sublabel?: string;
  kind: NodeKind;
  product: Product;
  severity: Severity;
  hops: number;
  url?: string;
  evidenceIds: string[];
  meta: Record<string, string | number | boolean>;
}

export interface GraphEdge {
  id: string;
  source: string;
  target: string;
  relation: string;
  product: Product;
  severity: Severity;
  critical: boolean;
}

export interface BlastGraph {
  nodes: GraphNode[];
  edges: GraphEdge[];
  criticalPaths: string[][];
  stats: {
    nodeCount: number;
    edgeCount: number;
    maxHops: number;
    downstreamIssues: number;
    teamsAffected: number;
    peopleAffected: number;
    productsTouched: Product[];
  };
}

export interface Assessment {
  issueKey: string;
  issueSummary: string;
  projectKey: string;
  score: number;
  verdict: Verdict;
  verdictReason: string;
  pillars: PillarScore[];
  evidence: Evidence[];
  blockers: Evidence[];
  graph: BlastGraph;
  sources: SourceStatus[];
  waiversApplied: string[];
  preflight: McpPreflightSummary;
  /** Deterministic fingerprint of the inputs that produced this assessment. */
  fingerprint: string;
  /** SHA-256 snapshot hash of the issue fields pinned by risk waivers. */
  issueSnapshotHash?: string;
  engineVersion: string;
  assessedAt: number;
  fixVersions: string[];
  issueUrl: string;
  trigger: AssessmentTrigger;
}

export type AssessmentTrigger = 'manual' | 'panel-load' | 'jira-event' | 'confluence-event' | 'mcp' | 'rovo' | 'batch' | 'macro';

export type McpDecision = 'ALLOWED' | 'WARNED' | 'BLOCKED';

export interface McpAuditEntry {
  id: string;
  tool: string;
  agentName: string;
  accountId: string;
  issueKey?: string;
  scope?: string;
  decision: McpDecision;
  score?: number;
  latencyMs: number;
  summary: string;
  createdAt: number;
  isDemo: boolean;
}

export interface AssessmentHistoryPoint {
  issueKey: string;
  score: number;
  verdict: Verdict;
  blockers: number;
  assessedAt: number;
  trigger: AssessmentTrigger;
}

export interface Actor {
  accountId: string;
  /** ui = a human inside Jira/Confluence; agent = Rovo or an external MCP client; system = trigger. */
  channel: 'ui' | 'agent' | 'system';
  agentName?: string;
  displayName?: string;
}
