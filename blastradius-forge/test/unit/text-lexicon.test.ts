import { describe, expect, it } from 'vitest';
import { detectConcepts, detectFailureModes, conceptsConflict } from '../../src/domain/lexicon';
import { htmlSections, normativeForce, sentences, serviceTags, tfidfSimilarities } from '../../src/domain/text';
import { canonicalJson, sha256Of } from '../../src/domain/hash';
import { adrStatus, classifyPage, priorityRank } from '../../src/domain/classify';

describe('normativeForce (RFC 2119)', () => {
  it.each([
    ['Ledger writes MUST NOT be deferred to queues.', 'MUST_NOT'],
    ['Services shall never write to ledger tables.', 'MUST_NOT'],
    ['Never store card numbers in logs.', 'MUST_NOT'],
    ['Teams should not add new vendors without review.', 'SHOULD_NOT'],
    ['All postings MUST be committed in one transaction.', 'MUST'],
    ['Only the ledger service may write ledger rows.', 'MUST'],
    ['Workers SHOULD use exponential backoff.', 'SHOULD'],
    ['The team discussed the options.', undefined],
  ])('%s → %s', (sentence, force) => {
    expect(normativeForce(sentence)).toBe(force);
  });

  it('does not treat a negative purpose clause as a prohibition', () => {
    expect(normativeForce('Every posting MUST carry an idempotency key so a retried request can never post twice.')).toBe('MUST');
  });
});

describe('detectConcepts', () => {
  it('maps different wording onto the same concept', () => {
    const ids = (t: string) => detectConcepts(t).map((c) => c.conceptId);
    expect(ids('Balances become eventually consistent')).toContain('eventual-consistency');
    expect(ids('Move postings onto a Kafka pipeline')).toContain('async-processing');
    expect(ids('Use a single ACID transaction')).toContain('strong-consistency');
  });

  it('suppresses a generic "retry" hit when the text adopts bounded retries', () => {
    const ids = detectConcepts('Replace fixed-interval retries with exponential backoff and a retry budget').map((c) => c.conceptId);
    expect(ids).toContain('bounded-retries');
    expect(ids).not.toContain('unbounded-retries');
  });

  it('keeps strong unbounded-retry phrases even when backoff is mentioned elsewhere', () => {
    const ids = detectConcepts('Postings are retried automatically until they succeed; backoff is out of scope').map((c) => c.conceptId);
    expect(ids).toEqual(expect.arrayContaining(['unbounded-retries', 'bounded-retries']));
  });

  it('ignores weak hits entirely in strongOnly mode', () => {
    expect(detectConcepts('a retried request', [], { strongOnly: true })).toEqual([]);
    expect(detectConcepts('a retried request').map((c) => c.conceptId)).toEqual(['unbounded-retries']);
  });

  it('respects word boundaries (no "cache" inside "cachet")', () => {
    expect(detectConcepts('The brand has a certain cachet').map((c) => c.conceptId)).not.toContain('caching');
  });

  it('matches custom registry keywords literally', () => {
    expect(detectConcepts('We will call the mainframe directly', ['mainframe'])).toEqual([{ conceptId: 'kw:mainframe', phrase: 'mainframe' }]);
  });

  it('knows which concepts are in tension', () => {
    expect(conceptsConflict('eventual-consistency', 'strong-consistency')).toBe(true);
    expect(conceptsConflict('strong-consistency', 'eventual-consistency')).toBe(true);
    expect(conceptsConflict('caching', 'encryption')).toBe(false);
  });

  it('detects failure modes in postmortem prose', () => {
    expect(detectFailureModes('a retry storm double-charged merchants').map((m) => m.id)).toEqual(expect.arrayContaining(['retry-storm', 'double-processing']));
  });
});

describe('text utilities', () => {
  it('splits storage-format HTML into headed sections', () => {
    const s = htmlSections('<h2>Decision</h2><ul><li>A MUST happen.</li><li>B SHOULD happen.</li></ul><h2>Consequences</h2><p>Slower.</p>');
    expect(s.map((x) => x.heading)).toEqual(['Decision', 'Consequences']);
    expect(sentences(s[0]!.text)).toEqual(['A MUST happen.', 'B SHOULD happen.']);
  });

  it('ranks the most similar document highest', () => {
    const [a, b] = tfidfSimilarities('async ledger postings eventual consistency', ['ledger postings must be acid and never eventual consistency', 'marketing site color palette refresh']);
    expect(a!).toBeGreaterThan(b!);
    expect(b).toBe(0);
  });

  it('derives service tags from labels and components but drops process labels', () => {
    expect(serviceTags(['payments-ledger', 'incident', 'ai-assisted', 'blastradius-demo'], ['Settlement'])).toEqual(['payments-ledger', 'settlement']);
  });
});

describe('hashing & classification', () => {
  it('canonical JSON is key-order independent', () => {
    expect(canonicalJson({ b: 1, a: { d: 2, c: [3, { f: 1, e: 2 }] } })).toBe(canonicalJson({ a: { c: [3, { e: 2, f: 1 }], d: 2 }, b: 1 }));
    expect(sha256Of({ x: 1, y: 2 })).toBe(sha256Of({ y: 2, x: 1 }));
    expect(sha256Of({ x: 1 })).toMatch(/^[0-9a-f]{64}$/);
  });

  it('classifies Confluence pages by title and label', () => {
    expect(classifyPage('ADR-014: Ledger', [])).toBe('adr');
    expect(classifyPage('Ledger design', ['architecture-decision'])).toBe('adr');
    expect(classifyPage('Postmortem: Q3 outage', [])).toBe('postmortem');
    expect(classifyPage('Runbook: export rollback', [])).toBe('runbook');
    expect(classifyPage('Go/No-Go Brief · PAY-1 · x', [])).toBe('brief');
    expect(classifyPage('Team lunch', [])).toBe('other');
  });

  it('reads ADR status from body or labels', () => {
    expect(adrStatus('Status: Superseded by ADR-014', [])).toBe('superseded');
    expect(adrStatus('Status: Proposed', [])).toBe('proposed');
    expect(adrStatus('no status line', ['deprecated'])).toBe('deprecated');
  });

  it('ranks priorities', () => {
    expect(priorityRank('Highest')).toBe(1);
    expect(priorityRank('P2')).toBe(2);
    expect(priorityRank(undefined)).toBeGreaterThanOrEqual(3);
  });
});
