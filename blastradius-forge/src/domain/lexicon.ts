/**
 * Architecture concept lexicon.
 *
 * Each concept has surface phrases (matched on normalized text, with word boundaries)
 * and the concepts it is in tension with. This is the "semantic" half of the Living ADR
 * conflict detector: an ADR that mandates `strong-consistency` conflicts with a change
 * proposing `eventual-consistency` even when the two texts share no keywords.
 */
import { normalize } from './text';

export interface Concept {
  id: string;
  label: string;
  phrases: string[];
  conflictsWith: string[];
  /** Failure modes this concept is historically associated with (postmortem matching). */
  failureModes?: string[];
  /** Failure modes this concept mitigates when the change also mentions it. */
  mitigates?: string[];
  /**
   * Generic words that only weakly signal the concept (e.g. "retry"). A weak hit is dropped when one of
   * `suppressedBy` is also present ("retry budget with exponential backoff" is not an unbounded retry),
   * and ignored entirely when callers ask for strong hits only (positive ADR mandates).
   */
  weakPhrases?: string[];
  suppressedBy?: string[];
}

export const CONCEPTS: Concept[] = [
  {
    id: 'strong-consistency',
    label: 'Strong consistency / ACID',
    phrases: ['strong consistency', 'strongly consistent', 'acid', 'serializable', 'atomic commit', 'single transaction', 'transactional', 'synchronous commit', 'read-your-writes', 'linearizable'],
    conflictsWith: ['eventual-consistency', 'async-processing', 'best-effort-delivery'],
  },
  {
    id: 'eventual-consistency',
    label: 'Eventual consistency',
    phrases: ['eventual consistency', 'eventually consistent', 'eventual-consistency', 'stale reads', 'reconcile later', 'reconciliation job', 'convergence'],
    conflictsWith: ['strong-consistency', 'double-entry'],
    failureModes: ['data-inconsistency', 'double-processing'],
  },
  {
    id: 'double-entry',
    label: 'Double-entry bookkeeping',
    phrases: ['double-entry', 'double entry', 'balanced journal', 'debit and credit', 'debits and credits', 'ledger invariant', 'zero-sum'],
    conflictsWith: ['eventual-consistency', 'async-processing'],
  },
  {
    id: 'async-processing',
    label: 'Asynchronous / event-driven processing',
    phrases: ['async', 'asynchronous', 'asynchronously', 'event-driven', 'event driven', 'message queue', 'queue', 'kafka', 'pub/sub', 'pubsub', 'fire-and-forget', 'fire and forget', 'background worker', 'outbox'],
    conflictsWith: ['strong-consistency', 'synchronous-processing', 'double-entry'],
    failureModes: ['retry-storm', 'double-processing', 'backpressure'],
  },
  {
    id: 'synchronous-processing',
    label: 'Synchronous processing',
    phrases: ['synchronous', 'synchronously', 'blocking call', 'request/response', 'in-line', 'inline processing'],
    conflictsWith: ['async-processing'],
  },
  {
    id: 'best-effort-delivery',
    label: 'Best-effort / at-most-once delivery',
    phrases: ['best effort', 'best-effort', 'at-most-once', 'at most once', 'drop messages', 'lossy'],
    conflictsWith: ['strong-consistency', 'exactly-once'],
  },
  {
    id: 'exactly-once',
    label: 'Exactly-once / idempotent processing',
    phrases: ['exactly-once', 'exactly once', 'idempotent', 'idempotency key', 'idempotency', 'deduplication', 'dedupe'],
    conflictsWith: ['best-effort-delivery'],
    mitigates: ['double-processing'],
  },
  {
    id: 'unbounded-retries',
    label: 'Aggressive / unbounded retries',
    phrases: ['automatic retry', 'retried automatically', 'retry loop', 'retry forever', 'until they succeed', 'until it succeeds', 'retry until', 'infinite retry', 'immediate retry', 'retry immediately', 'retried immediately', 'aggressive retry', 'tight loop'],
    weakPhrases: ['retry', 'retries', 'retried', 'retrying'],
    suppressedBy: ['bounded-retries'],
    conflictsWith: ['bounded-retries'],
    failureModes: ['retry-storm', 'thundering-herd', 'double-processing'],
  },
  {
    id: 'bounded-retries',
    label: 'Bounded retries with backoff',
    phrases: ['exponential backoff', 'backoff', 'jitter', 'circuit breaker', 'retry budget', 'max retries', 'bounded retries'],
    conflictsWith: ['unbounded-retries'],
    mitigates: ['retry-storm', 'thundering-herd'],
  },
  {
    id: 'direct-db-access',
    label: 'Direct cross-service database access',
    phrases: ['direct database access', 'direct db access', 'read from their database', 'shared database', 'query the ledger database', 'cross-service query', 'bypass the api', 'direct sql'],
    conflictsWith: ['api-boundary'],
    failureModes: ['schema-coupling'],
  },
  {
    id: 'api-boundary',
    label: 'Service API boundary / ownership',
    phrases: ['through the api', 'via the api', 'public api', 'service boundary', 'owned by', 'single writer', 'only the ledger service', 'api contract'],
    conflictsWith: ['direct-db-access'],
  },
  {
    id: 'destructive-migration',
    label: 'Destructive schema migration',
    phrases: ['drop column', 'drop table', 'rename column', 'destructive migration', 'backfill in place', 'alter table', 'truncate table', 'schema rewrite'],
    conflictsWith: ['expand-contract'],
    failureModes: ['migration-lock', 'data-loss'],
  },
  {
    id: 'expand-contract',
    label: 'Expand/contract (backward compatible) migrations',
    phrases: ['expand/contract', 'expand and contract', 'backward compatible', 'backwards compatible', 'online migration', 'dual write', 'shadow table'],
    conflictsWith: ['destructive-migration'],
    mitigates: ['migration-lock', 'data-loss'],
  },
  {
    id: 'big-bang-release',
    label: 'Big-bang release',
    phrases: ['big bang', 'big-bang', 'all at once', 'hard cutover', 'flip the switch', 'full rollout', '100% rollout', 'cutover'],
    conflictsWith: ['progressive-delivery'],
    failureModes: ['wide-blast-radius'],
  },
  {
    id: 'progressive-delivery',
    label: 'Progressive delivery (flags / canary)',
    phrases: ['feature flag', 'feature toggle', 'canary', 'percentage rollout', 'staged rollout', 'dark launch', 'kill switch', 'blue/green', 'blue-green'],
    conflictsWith: ['big-bang-release'],
    mitigates: ['wide-blast-radius'],
  },
  {
    id: 'plaintext-sensitive-data',
    label: 'Unencrypted sensitive data',
    phrases: ['plaintext', 'plain text', 'unencrypted', 'log the card', 'log pii', 'store card number', 'pan in logs', 'disable encryption'],
    conflictsWith: ['encryption-at-rest'],
    failureModes: ['data-exposure'],
  },
  {
    id: 'encryption-at-rest',
    label: 'Encryption & PII protection',
    phrases: ['encrypted at rest', 'encryption at rest', 'tokenized', 'tokenization', 'pii', 'pci', 'kms', 'field-level encryption'],
    conflictsWith: ['plaintext-sensitive-data'],
  },
  {
    id: 'caching',
    label: 'Caching layer',
    phrases: ['cache', 'caching', 'cached', 'redis', 'memcached', 'ttl', 'cdn'],
    conflictsWith: ['no-cache-financial'],
    failureModes: ['cache-stampede', 'stale-data'],
  },
  {
    id: 'no-cache-financial',
    label: 'Authoritative reads (no caching)',
    phrases: ['never cache', 'must not be cached', 'authoritative read', 'source of truth', 'no caching'],
    conflictsWith: ['caching'],
  },
  {
    id: 'new-third-party',
    label: 'New third-party dependency',
    phrases: ['new vendor', 'third-party', 'third party', 'external provider', 'saas provider', 'new sdk', 'new dependency'],
    conflictsWith: ['approved-vendors'],
    failureModes: ['dependency-outage'],
  },
  {
    id: 'approved-vendors',
    label: 'Approved vendor list',
    phrases: ['approved vendor', 'vendor review', 'security review', 'procurement'],
    conflictsWith: ['new-third-party'],
  },
];

/** Postmortem failure-mode taxonomy used to recognise recurring incidents. */
export const FAILURE_MODES: Record<string, { label: string; phrases: string[] }> = {
  'retry-storm': { label: 'Retry storm', phrases: ['retry storm', 'retry amplification', 'retries amplified', 'retry loop', 'thundering retries'] },
  'thundering-herd': { label: 'Thundering herd', phrases: ['thundering herd', 'stampede of requests', 'synchronized clients'] },
  'double-processing': { label: 'Duplicate processing / double charge', phrases: ['double charge', 'double-charged', 'duplicate settlement', 'duplicate payment', 'processed twice', 'duplicate events', 'double posting'] },
  'data-inconsistency': { label: 'Data inconsistency', phrases: ['inconsistent balance', 'ledger drift', 'out of balance', 'reconciliation mismatch', 'data inconsistency', 'imbalanced'] },
  backpressure: { label: 'Queue backlog / backpressure', phrases: ['queue backlog', 'consumer lag', 'backpressure', 'queue depth'] },
  'migration-lock': { label: 'Migration table lock', phrases: ['table lock', 'migration lock', 'locked the table', 'long-running migration'] },
  'data-loss': { label: 'Data loss', phrases: ['data loss', 'lost records', 'dropped rows'] },
  'wide-blast-radius': { label: 'Wide blast radius', phrases: ['all customers', 'global outage', 'full outage', 'every region'] },
  'data-exposure': { label: 'Sensitive data exposure', phrases: ['exposed pii', 'leaked', 'data exposure', 'card numbers in logs'] },
  'cache-stampede': { label: 'Cache stampede', phrases: ['cache stampede', 'cache miss storm', 'cold cache'] },
  'stale-data': { label: 'Stale data served', phrases: ['stale data', 'stale balance', 'served stale'] },
  'dependency-outage': { label: 'Third-party outage', phrases: ['vendor outage', 'provider outage', 'third-party outage', 'upstream outage'] },
  'schema-coupling': { label: 'Schema coupling', phrases: ['schema change broke', 'coupled schema', 'downstream schema'] },
};

export const CONCEPT_BY_ID: Map<string, Concept> = new Map(CONCEPTS.map((c) => [c.id, c]));

function phraseRegex(phrase: string): RegExp {
  const escaped = normalize(phrase).replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '[\\s-]+');
  return new RegExp(`(^|[^a-z0-9])${escaped}($|[^a-z0-9])`, 'i');
}

const regexCache = new Map<string, RegExp>();
function cachedRegex(phrase: string): RegExp {
  let re = regexCache.get(phrase);
  if (!re) {
    re = phraseRegex(phrase);
    regexCache.set(phrase, re);
  }
  return re;
}

export function containsPhrase(text: string, phrase: string): boolean {
  return cachedRegex(phrase).test(normalize(text));
}

export interface ConceptHit {
  conceptId: string;
  phrase: string;
  /** True when only a generic word matched (see Concept.weakPhrases). */
  weak?: boolean;
}

export interface DetectOptions {
  /** Ignore weak (generic-word) hits entirely. */
  strongOnly?: boolean;
}

/** Find concepts mentioned in text. Custom keywords (not in the lexicon) are matched literally. */
export function detectConcepts(text: string, extraKeywords: string[] = [], options: DetectOptions = {}): ConceptHit[] {
  const norm = normalize(text);
  const hits: ConceptHit[] = [];
  for (const concept of CONCEPTS) {
    const strong = concept.phrases.find((phrase) => cachedRegex(phrase).test(norm));
    if (strong) {
      hits.push({ conceptId: concept.id, phrase: strong });
      continue;
    }
    if (options.strongOnly) continue;
    const weak = concept.weakPhrases?.find((phrase) => cachedRegex(phrase).test(norm));
    if (weak) hits.push({ conceptId: concept.id, phrase: weak, weak: true });
  }
  const present = new Set(hits.map((h) => h.conceptId));
  const kept = hits.filter((h) => !h.weak || !(CONCEPT_BY_ID.get(h.conceptId)?.suppressedBy ?? []).some((id) => present.has(id)));
  for (const kw of extraKeywords) {
    if (CONCEPT_BY_ID.has(kw)) continue;
    if (kw.trim() && cachedRegex(kw).test(norm)) kept.push({ conceptId: `kw:${normalize(kw)}`, phrase: kw });
  }
  return kept;
}

export function detectFailureModes(text: string): { id: string; label: string; phrase: string }[] {
  const norm = normalize(text);
  const out: { id: string; label: string; phrase: string }[] = [];
  for (const [id, mode] of Object.entries(FAILURE_MODES)) {
    const phrase = mode.phrases.find((p) => cachedRegex(p).test(norm));
    if (phrase) out.push({ id, label: mode.label, phrase });
  }
  return out;
}

export function conceptLabel(id: string): string {
  if (id.startsWith('kw:')) return `“${id.slice(3)}”`;
  return CONCEPT_BY_ID.get(id)?.label ?? id;
}

export function conceptsConflict(a: string, b: string): boolean {
  if (a === b) return false;
  return Boolean(CONCEPT_BY_ID.get(a)?.conflictsWith.includes(b) || CONCEPT_BY_ID.get(b)?.conflictsWith.includes(a));
}
