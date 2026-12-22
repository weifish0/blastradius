/**
 * Judge Demo scenario content: "Switch Payment Ledger to Async Eventual Consistency".
 * Every artefact is real Jira / Confluence content created in the judge's own site and labelled
 * `blastradius-demo` so it can be found and removed by the cleanup step.
 */

export { DEMO_LABEL } from './assessmentService';
import { DEMO_LABEL } from './assessmentService';
export const DEMO_VERSION_NAME = 'Payments 2.4';
export const DEMO_SPACE_KEY = 'BRDEMO';

export type DemoPageSlug = 'adr014' | 'adr009' | 'adr003' | 'postmortem' | 'runbook';

export interface DemoPageSpec {
  slug: DemoPageSlug;
  title: string;
  labels: string[];
  storage: string;
}

export const DEMO_PAGES: DemoPageSpec[] = [
  {
    slug: 'adr014',
    title: 'ADR-014: Strict Double-Entry ACID Ledger',
    labels: ['adr', 'payments-ledger', 'architecture-decision', DEMO_LABEL],
    storage: `<p><strong>Status:</strong> Accepted</p>
<p><strong>Owners:</strong> Ledger Platform team · <strong>Services:</strong> payments-ledger, settlement · <strong>Decided:</strong> 2026-03-02</p>
<h2>Context</h2>
<p>The payments-ledger is the financial source of truth for merchant balances, payouts and chargebacks. In 2025 an eventually consistent prototype produced balance drift that took finance three weeks to reconcile.</p>
<h2>Decision</h2>
<ul>
<li>All ledger postings MUST be committed synchronously in a single ACID transaction that keeps debits and credits balanced (double-entry).</li>
<li>Ledger writes MUST NOT be deferred to asynchronous queues or rely on eventual consistency; merchant balances are always read-your-writes.</li>
<li>Only the payments-ledger service may write to ledger tables; other services MUST go through the ledger API.</li>
</ul>
<h2>Consequences</h2>
<p>Throughput is bounded by the primary database. Teams needing asynchronous fan-out must publish events <em>after</em> the ledger transaction commits (transactional outbox) rather than replacing it.</p>`,
  },
  {
    slug: 'adr009',
    title: 'ADR-009: Settlement Retry Policy — Exponential Backoff with Jitter',
    labels: ['adr', 'settlement', 'payments-ledger', DEMO_LABEL],
    storage: `<p><strong>Status:</strong> Accepted</p>
<p><strong>Services:</strong> settlement, payments-ledger</p>
<h2>Context</h2>
<p>Immediate retries against the ledger amplified a minor database brown-out into a full outage (see Postmortem: Q3 Settlement Retry Storm).</p>
<h2>Decision</h2>
<ul>
<li>Settlement workers SHOULD use exponential backoff with jitter and a bounded retry budget of five attempts.</li>
<li>Every ledger posting MUST carry an idempotency key so a retried request can never post twice.</li>
</ul>
<h2>Consequences</h2>
<p>Retried settlements complete more slowly but can never double-post.</p>`,
  },
  {
    slug: 'adr003',
    title: 'ADR-003: Session Cache for Merchant Balances',
    labels: ['adr', 'superseded', DEMO_LABEL],
    storage: `<p><strong>Status:</strong> Superseded by ADR-014</p>
<h2>Decision</h2>
<p>Merchant balances MUST be served from the session cache with a 60 second TTL.</p>
<h2>History</h2>
<p>Superseded in March 2026 after stale balances caused incorrect payout decisions.</p>`,
  },
  {
    slug: 'postmortem',
    title: 'Postmortem: Q3 Settlement Retry Storm',
    labels: ['postmortem', 'payments-ledger', 'settlement', 'incident-review', DEMO_LABEL],
    storage: `<p><strong>Severity:</strong> SEV-1 · <strong>Duration:</strong> 2h 47m · <strong>Services:</strong> payments-ledger, settlement</p>
<h2>Summary</h2>
<p>An asynchronous settlement worker retried failed ledger postings in a tight loop during a database failover.</p>
<h2>Impact</h2>
<p>1,284 merchants were double-charged and the ledger was out of balance for 19 hours.</p>
<h2>Root cause</h2>
<p>The async settlement worker retried failed ledger postings immediately and without idempotency keys, creating a retry storm that posted duplicate settlements and left the ledger out of balance.</p>
<h2>Action items</h2>
<ul>
<li>Add idempotency keys to every ledger posting (owner: Ledger Platform).</li>
<li>Enforce exponential backoff with jitter for settlement retries (ADR-009).</li>
<li>Alert on reconciliation mismatch within five minutes.</li>
</ul>`,
  },
  {
    slug: 'runbook',
    title: 'Runbook: Ledger Export Rollback',
    labels: ['runbook', 'ledger-export', DEMO_LABEL],
    storage: `<h2>When to use</h2>
<p>Use this runbook if the merchant CSV export produces malformed files after a release.</p>
<h2>Rollback plan</h2>
<ol><li>Disable the <code>ledger-export-merchant-ref</code> feature flag.</li><li>Re-run the export job for affected merchants.</li><li>Post an update in #payments-ops.</li></ol>`,
  },
];

export type DemoIssueSlug = 'target' | 'blocker' | 'incident' | 'epic' | 'payout' | 'recon' | 'chargeback' | 'safe' | 'caution';

export interface DemoIssueSpec {
  slug: DemoIssueSlug;
  summary: string;
  kind: 'story' | 'task' | 'epic' | 'bug' | 'incident';
  labels: string[];
  priority: 'Highest' | 'High' | 'Medium' | 'Low';
  description: string;
  fixVersion?: boolean;
  parent?: DemoIssueSlug;
  assignToMe?: boolean;
}

export const DEMO_ISSUES: DemoIssueSpec[] = [
  {
    slug: 'epic',
    summary: 'Merchant Payouts v3',
    kind: 'epic',
    labels: ['payouts', DEMO_LABEL],
    priority: 'High',
    description: 'Instant payouts for merchants in 14 markets. Depends on accurate real-time ledger balances.',
  },
  {
    slug: 'target',
    summary: 'Switch Payment Ledger to Async Eventual Consistency',
    kind: 'story',
    labels: ['payments-ledger', 'settlement', 'ai-assisted', DEMO_LABEL],
    priority: 'High',
    fixVersion: true,
    assignToMe: true,
    description: `Move ledger postings off the synchronous database transaction and onto an asynchronous Kafka event-driven pipeline to raise throughput for the year-end peak.

Merchant balances become eventually consistent; a nightly reconciliation job corrects any drift.

Failed postings will be retried automatically by the settlement worker until they succeed.

Implementation will be drafted by an AI coding agent from this ticket.`,
  },
  {
    slug: 'blocker',
    summary: 'Upgrade ledger database driver to support idempotency keys',
    kind: 'task',
    labels: ['payments-ledger', DEMO_LABEL],
    priority: 'High',
    description: 'The current driver cannot attach idempotency keys to postings. Required before any change to the posting pipeline (Postmortem action item).',
  },
  {
    slug: 'incident',
    summary: 'INCIDENT: Ledger primary CPU saturation — payments-ledger degraded',
    kind: 'incident',
    labels: ['incident', 'sev1', 'payments-ledger', DEMO_LABEL],
    priority: 'Highest',
    description: 'p99 latency on ledger postings is 4.8s (SLO 400ms) since 09:12 UTC. The ledger primary database is CPU-bound. Incident commander: on-call payments SRE.',
  },
  {
    slug: 'payout',
    summary: 'Instant payout balance check for merchants',
    kind: 'story',
    labels: ['payouts', DEMO_LABEL],
    priority: 'High',
    parent: 'epic',
    assignToMe: true,
    description: 'Before releasing an instant payout, read the merchant balance from the ledger and reject payouts that would overdraw it.',
  },
  {
    slug: 'recon',
    summary: 'Finance month-end reconciliation export',
    kind: 'task',
    labels: ['finance', DEMO_LABEL],
    priority: 'Medium',
    description: 'Month-end export of balanced ledger journals for the finance close. Assumes balances are final at export time.',
  },
  {
    slug: 'chargeback',
    summary: 'Chargeback dispute ledger sync',
    kind: 'story',
    labels: ['disputes', DEMO_LABEL],
    priority: 'Medium',
    parent: 'epic',
    description: 'Mirror chargeback holds into the ledger so disputed funds are never paid out.',
  },
  {
    slug: 'safe',
    summary: 'Add merchant reference column to ledger CSV export',
    kind: 'task',
    labels: ['ledger-export', DEMO_LABEL],
    priority: 'Low',
    assignToMe: true,
    fixVersion: true,
    description: `Additive, backward compatible change: append a merchant_reference column to the CSV export.

Shipped behind the feature flag ledger-export-merchant-ref with a percentage rollout.

Rollback plan: disable the flag (see linked runbook).`,
  },
  {
    slug: 'caution',
    summary: 'Feature-flagged exponential backoff for settlement worker',
    kind: 'story',
    labels: ['settlement', DEMO_LABEL],
    priority: 'Medium',
    assignToMe: true,
    fixVersion: true,
    description: `Replace fixed-interval retries in the settlement worker with exponential backoff with jitter and a retry budget of five attempts, as required by ADR-009.

Rolled out as a canary behind the settlement-backoff feature flag. Rollback plan: turn the flag off.`,
  },
];

/** "A blocks B" links. */
export const DEMO_BLOCKS: [DemoIssueSlug, DemoIssueSlug][] = [
  ['blocker', 'target'],
  ['target', 'payout'],
  ['target', 'chargeback'],
  ['target', 'epic'],
  ['payout', 'recon'],
];

export const DEMO_REMOTE_LINKS: [DemoIssueSlug, DemoPageSlug][] = [
  ['target', 'adr014'],
  ['safe', 'runbook'],
  ['caution', 'adr009'],
];

/**
 * First agent sessions run during seeding. These are real tool calls through `runTool` (the exact code path
 * Rovo and external MCP clients hit), so the audit trail, scores and latencies are genuine, not canned.
 */
export const DEMO_AGENT_SESSIONS: { agentName: string; tool: 'check_ship_confidence' | 'get_active_adrs_for_scope' | 'get_blast_radius_graph'; issue?: DemoIssueSlug; scope?: string; plannedChange?: string; filesTouched?: string }[] = [
  { agentName: 'cursor', tool: 'check_ship_confidence', issue: 'safe', plannedChange: 'Add a merchant_reference column to the ledger CSV export behind the existing export endpoint.', filesTouched: 'services/ledger-export/csv.ts' },
  { agentName: 'claude-code', tool: 'check_ship_confidence', issue: 'target', plannedChange: 'Replace synchronous ledger writes with async events consumed by settlement, accepting eventual consistency between ledger and balances.', filesTouched: 'services/payments-ledger/writer.ts, services/settlement/consumer.ts' },
  { agentName: 'rovo-dev', tool: 'get_active_adrs_for_scope', scope: 'payments-ledger settlement' },
];
