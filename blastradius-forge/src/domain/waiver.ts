/**
 * Cryptographically auditable risk waivers.
 *
 * - integrityHash = SHA-256(canonical JSON of every decision-relevant field)
 * - chainHash     = SHA-256(prevChainHash + integrityHash) → tamper-evident, append-only waiver ledger
 * - issueSnapshotHash pins the waiver to the exact issue state it was granted for; material edits void it.
 *
 * Guardrail: agents (Rovo / external MCP clients) can only *request* waivers. Approval requires a human
 * acting through the Jira UI, enforced here in the domain layer — not just in the UI.
 */
import { sha256, sha256Of } from './hash';
import type { Actor, IssueSnapshot, Waiver } from './types';

export const GENESIS_HASH = '0'.repeat(64);
export const MAX_WAIVER_HOURS = 24 * 30;

export class GuardrailError extends Error {
  constructor(
    message: string,
    readonly code: 'AGENT_CANNOT_APPROVE' | 'INVALID_STATE' | 'INVALID_INPUT' | 'NOT_FOUND' | 'FORBIDDEN',
  ) {
    super(message);
    this.name = 'GuardrailError';
  }
}

/** Only the fields that change the meaning of a risk decision are hashed. */
export function issueSnapshotHash(issue: Pick<IssueSnapshot, 'key' | 'summary' | 'description' | 'fixVersions' | 'labels' | 'components'>): string {
  return sha256Of({
    key: issue.key,
    summary: issue.summary.trim(),
    description: issue.description.trim(),
    fixVersions: issue.fixVersions.map((v) => v.name).sort(),
    labels: [...issue.labels].sort(),
    components: [...issue.components].sort(),
  });
}

export function waiverPayload(w: Omit<Waiver, 'integrityHash' | 'chainHash' | 'prevChainHash'>): Record<string, unknown> {
  return {
    id: w.id,
    issueKey: w.issueKey,
    status: w.status,
    requestedByType: w.requestedByType,
    requesterAccountId: w.requesterAccountId,
    requesterAgent: w.requesterAgent ?? null,
    approverAccountId: w.approverAccountId ?? null,
    selfApproved: w.selfApproved,
    justification: w.justification,
    waivedEvidenceIds: [...w.waivedEvidenceIds].sort(),
    issueSnapshotHash: w.issueSnapshotHash,
    createdAt: w.createdAt,
    decidedAt: w.decidedAt ?? null,
    expiresAt: w.expiresAt,
  };
}

export function computeIntegrityHash(w: Omit<Waiver, 'integrityHash' | 'chainHash' | 'prevChainHash'>): string {
  return sha256Of(waiverPayload(w));
}

export function computeChainHash(prevChainHash: string, integrityHash: string): string {
  return sha256(`${prevChainHash}:${integrityHash}`);
}

export interface WaiverRequestInput {
  id: string;
  issue: IssueSnapshot;
  evidenceIds: string[];
  justification: string;
  expiresInHours: number;
  actor: Actor;
  now: number;
  prevChainHash: string;
  /** Humans in the UI may request + approve in one step (recorded as selfApproved). */
  approveImmediately?: boolean;
  isDemo?: boolean;
}

export function createWaiver(input: WaiverRequestInput): Waiver {
  const justification = input.justification.trim();
  if (justification.length < 20) throw new GuardrailError('Justification must be at least 20 characters so auditors can understand the decision.', 'INVALID_INPUT');
  if (justification.length > 2000) throw new GuardrailError('Justification must be at most 2000 characters.', 'INVALID_INPUT');
  const ids = [...new Set(input.evidenceIds.map((e) => e.trim()).filter(Boolean))].sort();
  if (ids.length === 0) throw new GuardrailError('Select at least one blocker to waive.', 'INVALID_INPUT');
  if (!Number.isFinite(input.expiresInHours) || input.expiresInHours <= 0 || input.expiresInHours > MAX_WAIVER_HOURS)
    throw new GuardrailError(`Waivers must expire within 1–${MAX_WAIVER_HOURS} hours.`, 'INVALID_INPUT');
  if (input.approveImmediately && input.actor.channel !== 'ui')
    throw new GuardrailError('AI agents cannot approve risk waivers. A human must approve this request in Jira.', 'AGENT_CANNOT_APPROVE');

  const base: Omit<Waiver, 'integrityHash' | 'chainHash' | 'prevChainHash'> = {
    id: input.id,
    issueKey: input.issue.key,
    status: input.approveImmediately ? 'APPROVED' : 'PENDING',
    requestedByType: input.actor.channel === 'ui' ? 'human' : 'agent',
    requesterAccountId: input.actor.accountId,
    requesterAgent: input.actor.channel === 'ui' ? undefined : input.actor.agentName ?? 'unknown-agent',
    approverAccountId: input.approveImmediately ? input.actor.accountId : undefined,
    approverName: input.approveImmediately ? input.actor.displayName : undefined,
    selfApproved: Boolean(input.approveImmediately),
    justification,
    waivedEvidenceIds: ids,
    issueSnapshotHash: issueSnapshotHash(input.issue),
    createdAt: input.now,
    decidedAt: input.approveImmediately ? input.now : undefined,
    expiresAt: input.now + Math.round(input.expiresInHours * 3_600_000),
    isDemo: Boolean(input.isDemo),
  };
  const integrityHash = computeIntegrityHash(base);
  return { ...base, integrityHash, prevChainHash: input.prevChainHash, chainHash: computeChainHash(input.prevChainHash, integrityHash) };
}

export function decideWaiver(
  waiver: Waiver,
  decision: 'APPROVED' | 'REJECTED' | 'REVOKED',
  actor: Actor,
  now: number,
  prevChainHash: string,
): Waiver {
  if (actor.channel !== 'ui') throw new GuardrailError('AI agents cannot approve, reject or revoke risk waivers. A human must decide in Jira.', 'AGENT_CANNOT_APPROVE');
  if (decision === 'REVOKED' ? waiver.status !== 'APPROVED' : waiver.status !== 'PENDING')
    throw new GuardrailError(`Waiver is ${waiver.status}; cannot mark it ${decision}.`, 'INVALID_STATE');
  if (decision === 'APPROVED' && now > waiver.expiresAt) throw new GuardrailError('Waiver request has expired; ask for a new one.', 'INVALID_STATE');
  const next: Omit<Waiver, 'integrityHash' | 'chainHash' | 'prevChainHash'> = {
    ...waiver,
    status: decision,
    approverAccountId: actor.accountId,
    approverName: actor.displayName,
    selfApproved: decision === 'APPROVED' && waiver.requesterAccountId === actor.accountId && waiver.requestedByType === 'human',
    decidedAt: now,
  };
  const integrityHash = computeIntegrityHash(next);
  return { ...next, integrityHash, prevChainHash, chainHash: computeChainHash(prevChainHash, integrityHash) };
}

export type WaiverValidity = 'valid' | 'expired' | 'tampered' | 'stale-snapshot' | 'not-approved';

export function verifyWaiver(waiver: Waiver, now: number, currentIssue?: IssueSnapshot | string): WaiverValidity {
  const { integrityHash, chainHash, prevChainHash, ...rest } = waiver;
  if (computeIntegrityHash(rest) !== integrityHash) return 'tampered';
  if (computeChainHash(prevChainHash, integrityHash) !== chainHash) return 'tampered';
  if (waiver.status !== 'APPROVED') return 'not-approved';
  if (now > waiver.expiresAt) return 'expired';
  if (currentIssue) {
    const hash = typeof currentIssue === 'string' ? currentIssue : issueSnapshotHash(currentIssue);
    if (hash !== waiver.issueSnapshotHash) return 'stale-snapshot';
  }
  return 'valid';
}

/** Verify the append-only chain ordering: each record must point at its predecessor's chain hash. */
export type ChainLink = Pick<Waiver, 'id' | 'prevChainHash' | 'integrityHash' | 'chainHash'>;

export function verifyChain(waiversInOrder: ChainLink[]): { ok: boolean; brokenAt?: string; length: number; head: string } {
  let prev = GENESIS_HASH;
  for (const w of waiversInOrder) {
    if (w.prevChainHash !== prev) return { ok: false, brokenAt: w.id, length: waiversInOrder.length, head: prev };
    if (computeChainHash(w.prevChainHash, w.integrityHash) !== w.chainHash) return { ok: false, brokenAt: w.id, length: waiversInOrder.length, head: prev };
    prev = w.chainHash;
  }
  return { ok: true, length: waiversInOrder.length, head: prev };
}
