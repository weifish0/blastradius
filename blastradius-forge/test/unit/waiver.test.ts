import { describe, expect, it } from 'vitest';
import { createWaiver, decideWaiver, GENESIS_HASH, GuardrailError, MAX_WAIVER_HOURS, verifyChain, verifyWaiver, type WaiverRequestInput } from '../../src/domain/waiver';
import type { Actor } from '../../src/domain/types';
import { NOW, snapshot } from '../fixtures';

const human: Actor = { accountId: 'u-human', displayName: 'Rae Release', channel: 'ui' };
const approver: Actor = { accountId: 'u-vp', displayName: 'Vic VP', channel: 'ui' };
const agent: Actor = { accountId: 'u-human', displayName: 'Rae Release', channel: 'agent', agentName: 'cursor' };

const input = (over: Partial<WaiverRequestInput> = {}): WaiverRequestInput => ({
  id: 'w1',
  issue: snapshot(),
  evidenceIds: ['incident:PAY-4', 'adr:1:eventual-consistency'],
  justification: 'Hotfix required for regulatory deadline; rollback rehearsed.',
  expiresInHours: 24,
  actor: agent,
  now: NOW,
  prevChainHash: GENESIS_HASH,
  ...over,
});

describe('waiver integrity', () => {
  it('creates a PENDING agent request with SHA-256 integrity and chain hashes', () => {
    const w = createWaiver(input());
    expect(w.status).toBe('PENDING');
    expect(w.requestedByType).toBe('agent');
    expect(w.requesterAgent).toBe('cursor');
    expect(w.integrityHash).toMatch(/^[0-9a-f]{64}$/);
    expect(w.chainHash).not.toBe(w.integrityHash);
    expect(w.waivedEvidenceIds).toEqual(['adr:1:eventual-consistency', 'incident:PAY-4']); // sorted, deduped
    expect(verifyWaiver(w, NOW)).toBe('not-approved');
  });

  it('is deterministic for identical input', () => {
    expect(createWaiver(input()).integrityHash).toBe(createWaiver(input({ evidenceIds: ['incident:PAY-4', 'adr:1:eventual-consistency', 'incident:PAY-4'] })).integrityHash);
  });

  it('becomes valid only after a human approves it, and expires on time', () => {
    const pending = createWaiver(input());
    const approved = decideWaiver(pending, 'APPROVED', approver, NOW + 1000, pending.chainHash);
    expect(approved.approverName).toBe('Vic VP');
    expect(approved.selfApproved).toBe(false);
    expect(verifyWaiver(approved, NOW + 2000, snapshot())).toBe('valid');
    expect(verifyWaiver(approved, NOW + 25 * 3_600_000, snapshot())).toBe('expired');
  });

  it('detects tampering with any signed field', () => {
    const pending = createWaiver(input());
    const approved = decideWaiver(pending, 'APPROVED', approver, NOW, pending.chainHash);
    expect(verifyWaiver({ ...approved, justification: 'changed after approval!!!!!!' }, NOW)).toBe('tampered');
    expect(verifyWaiver({ ...approved, waivedEvidenceIds: ['incident:PAY-4', 'dep-blocker:PAY-3'] }, NOW)).toBe('tampered');
    expect(verifyWaiver({ ...approved, expiresAt: approved.expiresAt + 3_600_000 }, NOW)).toBe('tampered');
    expect(verifyWaiver({ ...approved, chainHash: 'f'.repeat(64) }, NOW)).toBe('tampered');
  });

  it('is voided when the issue changes materially after approval', () => {
    const pending = createWaiver(input());
    const approved = decideWaiver(pending, 'APPROVED', approver, NOW, pending.chainHash);
    expect(verifyWaiver(approved, NOW, snapshot({ description: 'Now also drops the balances table' }))).toBe('stale-snapshot');
  });

  it('records a human who requests and approves in one step as selfApproved', () => {
    const w = createWaiver(input({ actor: human, approveImmediately: true }));
    expect(w.status).toBe('APPROVED');
    expect(w.selfApproved).toBe(true);
  });
});

describe('waiver guardrails', () => {
  it('agents can never approve — not at creation …', () => {
    expect(() => createWaiver(input({ approveImmediately: true }))).toThrow(GuardrailError);
    try {
      createWaiver(input({ approveImmediately: true }));
    } catch (e) {
      expect((e as GuardrailError).code).toBe('AGENT_CANNOT_APPROVE');
    }
  });

  it('… nor afterwards, nor reject/revoke', () => {
    const pending = createWaiver(input());
    for (const d of ['APPROVED', 'REJECTED'] as const) expect(() => decideWaiver(pending, d, agent, NOW, pending.chainHash)).toThrow(/AI agents cannot/);
    expect(() => decideWaiver(pending, 'APPROVED', { ...approver, channel: 'system' }, NOW, pending.chainHash)).toThrow(/AI agents cannot/);
  });

  it('validates justification, evidence and expiry bounds', () => {
    expect(() => createWaiver(input({ justification: 'too short' }))).toThrow(/at least 20/);
    expect(() => createWaiver(input({ evidenceIds: [' '] }))).toThrow(/at least one/);
    expect(() => createWaiver(input({ expiresInHours: 0 }))).toThrow(/expire within/);
    expect(() => createWaiver(input({ expiresInHours: MAX_WAIVER_HOURS + 1 }))).toThrow(/expire within/);
  });

  it('enforces the state machine', () => {
    const pending = createWaiver(input());
    expect(() => decideWaiver(pending, 'REVOKED', approver, NOW, pending.chainHash)).toThrow(/cannot mark it REVOKED/);
    const approved = decideWaiver(pending, 'APPROVED', approver, NOW, pending.chainHash);
    expect(() => decideWaiver(approved, 'APPROVED', approver, NOW, approved.chainHash)).toThrow(/INVALID|cannot/);
    expect(decideWaiver(approved, 'REVOKED', approver, NOW, approved.chainHash).status).toBe('REVOKED');
    expect(() => decideWaiver(pending, 'APPROVED', approver, pending.expiresAt + 1, pending.chainHash)).toThrow(/expired/);
  });
});

describe('append-only ledger chain', () => {
  it('verifies an intact chain and pinpoints the first broken link', () => {
    const a = createWaiver(input({ id: 'a' }));
    const b = decideWaiver(a, 'APPROVED', approver, NOW, a.chainHash);
    const c = createWaiver(input({ id: 'c', prevChainHash: b.chainHash }));
    expect(verifyChain([a, b, c])).toMatchObject({ ok: true, length: 3, head: c.chainHash });
    expect(verifyChain([a, c])).toMatchObject({ ok: false, brokenAt: 'c' }); // deleted record
    expect(verifyChain([a, { ...b, integrityHash: 'e'.repeat(64) }, c])).toMatchObject({ ok: false, brokenAt: 'a', head: a.chainHash });
    expect(verifyChain([])).toMatchObject({ ok: true, head: GENESIS_HASH });
  });
});
