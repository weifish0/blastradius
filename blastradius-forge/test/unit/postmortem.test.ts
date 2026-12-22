import { describe, expect, it } from 'vitest';
import { changeFailureModes, matchPostmortems, mitigatedFailureModes, postmortemEvidence } from '../../src/domain/postmortem';
import { DAY, NOW, RETRY_POSTMORTEM, page } from '../fixtures';

const pm = page('900', 'Postmortem: Settlement Retry Storm', RETRY_POSTMORTEM, ['postmortem', 'settlement'], { lastModified: new Date(NOW - 40 * DAY).toISOString() });

describe('postmortem matcher', () => {
  it('derives failure modes a change is prone to, minus what it mitigates', () => {
    expect(changeFailureModes('settlement worker retries failed postings until they succeed')).toEqual(expect.arrayContaining(['retry-storm', 'double-processing']));
    expect(changeFailureModes('retries until they succeed, with exponential backoff and idempotency keys')).not.toContain('retry-storm');
    expect(mitigatedFailureModes('exponential backoff with jitter')).toEqual(['retry-storm', 'thundering-herd']);
  });

  it('flags a change that re-introduces the documented failure mode as high risk', () => {
    const [m] = matchPostmortems({ text: 'Async settlement worker: failed postings are retried automatically until they succeed', services: ['settlement'] }, [pm], NOW);
    expect(m!.recurringModes.map((r) => r.id)).toContain('retry-storm');
    expect(m!.sharedServices).toEqual(['settlement']);
    expect(m!.rootCause).toMatch(/retry storm/);
    const [e] = postmortemEvidence([m!]);
    expect(e!.severity).toBe('high');
    expect(e!.id).toBe('pm:900');
    expect(e!.detail).toMatch(/Verify these follow-ups/);
  });

  it('credits a change that implements the postmortem follow-up instead of penalising it', () => {
    const [m] = matchPostmortems({ text: 'Replace fixed retries in the settlement worker with exponential backoff and jitter', services: ['settlement'] }, [pm], NOW);
    expect(m!.recurringModes).toEqual([]);
    expect(m!.remediatedModes.map((r) => r.id)).toContain('retry-storm');
    const [e] = postmortemEvidence([m!]);
    expect(e!.id).toBe('pm-remediates:900');
    expect(e!.severity).toBe('info');
    expect(e!.deduction).toBe(0);
  });

  it('discounts old postmortems', () => {
    const old = { ...pm, lastModified: new Date(NOW - 400 * DAY).toISOString() };
    const text = { text: 'settlement retries until they succeed', services: ['settlement'] };
    const [recent] = matchPostmortems(text, [pm], NOW);
    const [aged] = matchPostmortems(text, [old], NOW);
    expect(aged!.risk).toBeLessThan(recent!.risk);
  });

  it('produces no evidence for unrelated changes', () => {
    const matches = matchPostmortems({ text: 'Update the marketing footer copy', services: ['website'] }, [pm], NOW);
    expect(postmortemEvidence(matches)).toEqual([]);
  });
});
