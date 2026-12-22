import { addComment, assertIssueKey, getIssue } from '../adapters/jira';
import { bulletList, code, doc, link, paragraph, strong, text } from '../domain/adf';
import type { Actor, Waiver } from '../domain/types';
import { createWaiver, decideWaiver, GENESIS_HASH, GuardrailError, verifyChain, verifyWaiver, type WaiverValidity } from '../domain/waiver';
import type { LedgerEntry } from '../persistence/store';
import { describeError } from '../platform/http';
import { DEMO_LABEL } from './assessmentService';
import { resolveSiteUrl, type Deps } from './deps';

async function chainHead(deps: Deps): Promise<string> {
  const ledger = await deps.store.ledger();
  return ledger.length ? ledger[ledger.length - 1]!.chainHash : GENESIS_HASH;
}

async function appendLedger(deps: Deps, w: Waiver, actor: Actor): Promise<void> {
  const entry: LedgerEntry = {
    id: `${w.id}:${w.status}:${w.decidedAt ?? w.createdAt}`.slice(0, 80),
    waiverId: w.id,
    status: w.status,
    actor: actor.channel === 'ui' ? `human:${actor.accountId}` : `agent:${actor.agentName ?? 'unknown'}:${actor.accountId}`,
    integrityHash: w.integrityHash,
    prevChainHash: w.prevChainHash,
    chainHash: w.chainHash,
    createdAt: w.decidedAt ?? w.createdAt,
  };
  await deps.store.appendLedger(entry);
}

export interface RequestWaiverInput {
  issueKey: string;
  evidenceIds?: string[];
  justification: string;
  expiresInHours: number;
  approveImmediately?: boolean;
}

export async function requestWaiver(deps: Deps, actor: Actor, input: RequestWaiverInput): Promise<{ waiver: Waiver; commentPosted: boolean; commentError?: string }> {
  const key = assertIssueKey(input.issueKey);
  const siteUrl = await resolveSiteUrl(deps);
  const { snapshot } = await getIssue(deps.jira, key, siteUrl);
  let evidenceIds = (input.evidenceIds ?? []).filter(Boolean);
  if (evidenceIds.length === 0) {
    const latest = await deps.store.latestAssessment(key);
    evidenceIds = latest?.blockers.map((b) => b.id) ?? [];
    if (!evidenceIds.length) throw new GuardrailError(`${key} has no recorded blockers to waive. Run a BlastRadius scan first.`, 'INVALID_INPUT');
  }
  const waiver = createWaiver({
    id: deps.newId('wvr'),
    issue: snapshot,
    evidenceIds,
    justification: input.justification,
    expiresInHours: input.expiresInHours,
    actor,
    now: deps.now(),
    prevChainHash: await chainHead(deps),
    approveImmediately: input.approveImmediately,
    isDemo: snapshot.labels.includes(DEMO_LABEL),
  });
  await deps.store.saveWaiver(waiver);
  await appendLedger(deps, waiver, actor);

  // Agents never approve; they leave a visible, auditable request on the Jira issue for a human.
  let commentPosted = false;
  let commentError: string | undefined;
  if (waiver.status === 'PENDING') {
    try {
      await addComment(
        deps.jira,
        key,
        doc(
          paragraph(strong(`BlastRadius: risk waiver requested by ${waiver.requestedByType === 'agent' ? `AI agent “${waiver.requesterAgent}”` : 'a teammate'}`)),
          paragraph(text(`Justification: “${waiver.justification}”`)),
          bulletList([[text('Waives: '), code(waiver.waivedEvidenceIds.join(', '))], [text(`Expires: ${new Date(waiver.expiresAt).toISOString().slice(0, 16).replace('T', ' ')} UTC`)], [text('Integrity hash: '), code(waiver.integrityHash)]]),
          paragraph(text('A human must approve or reject this request in the '), strong('BlastRadius Pre-Flight'), text(' panel on this issue. AI agents cannot self-approve. '), link('Open issue', `${siteUrl}/browse/${key}`)),
        ),
      );
      commentPosted = true;
    } catch (err) {
      commentError = describeError(err);
      deps.log('waiver comment failed', { key, error: commentError });
    }
  }
  return { waiver, commentPosted, commentError };
}

export async function decide(deps: Deps, actor: Actor, waiverId: string, decision: 'APPROVED' | 'REJECTED' | 'REVOKED'): Promise<Waiver> {
  const current = await deps.store.getWaiver(waiverId);
  if (!current) throw new GuardrailError('Waiver not found.', 'NOT_FOUND');
  const updated = decideWaiver(current, decision, actor, deps.now(), await chainHead(deps));
  await deps.store.saveWaiver(updated);
  await appendLedger(deps, updated, actor);
  return updated;
}

export interface WaiverView extends Waiver {
  validity: WaiverValidity;
}

export async function listWaiversWithValidity(deps: Deps, issueKey?: string, currentSnapshotHash?: string): Promise<{ waivers: WaiverView[]; chain: ReturnType<typeof verifyChain> }> {
  const [waivers, ledger] = await Promise.all([deps.store.listWaivers({ issueKey, limit: 100 }), deps.store.ledger()]);
  const now = deps.now();
  return { waivers: waivers.map((w) => ({ ...w, validity: verifyWaiver(w, now, currentSnapshotHash) })), chain: verifyChain(ledger) };
}
