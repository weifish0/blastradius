import { useState } from 'react';
import { Bot, CheckCircle2, Fingerprint, Link2, ShieldAlert, ShieldCheck, User } from 'lucide-react';
import type { ChainStatus, Evidence, WaiverView } from '../lib/types';
import { call, notify } from '../lib/bridge';
import { dateTime, relativeTime, shortHash } from '../lib/format';
import { Button, Empty, Lozenge, Modal, SectionMessage } from './ui';

const VALIDITY: Record<WaiverView['validity'], { tone: 'success' | 'warning' | 'danger' | 'neutral' | 'info'; label: string }> = {
  valid: { tone: 'success', label: 'Active' },
  'not-approved': { tone: 'info', label: 'Not active' },
  expired: { tone: 'neutral', label: 'Expired' },
  'stale-snapshot': { tone: 'warning', label: 'Voided by issue change' },
  tampered: { tone: 'danger', label: 'Integrity FAILED' },
};
const STATUS_TONE = { PENDING: 'info', APPROVED: 'success', REJECTED: 'danger', REVOKED: 'neutral' } as const;

export function WaiverRequestModal({ issueKey, blockers, isAdmin, onClose, onDone }: { issueKey: string; blockers: Evidence[]; isAdmin: boolean; onClose: () => void; onDone: () => void }) {
  const [selected, setSelected] = useState<Set<string>>(new Set(blockers.map((b) => b.id)));
  const [justification, setJustification] = useState('');
  const [hours, setHours] = useState(48);
  const [approveNow, setApproveNow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const tooShort = justification.trim().length < 20;

  const submit = async () => {
    setBusy(true);
    setError(undefined);
    try {
      await call('waiver.request', { issueKey, evidenceIds: [...selected], justification, expiresInHours: hours, approveNow });
      notify('success', approveNow ? 'Waiver approved and recorded' : 'Waiver requested', approveNow ? 'Self-approval is flagged in the audit trail.' : 'A project admin must approve it before it applies.');
      onDone();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title="Request a risk waiver"
      icon={<ShieldAlert size={20} color="var(--br-warning-text)" />}
      onClose={onClose}
      footer={
        <>
          <Button appearance="subtle" onClick={onClose}>
            Cancel
          </Button>
          <Button appearance="primary" loading={busy} disabled={tooShort || selected.size === 0} onClick={submit}>
            {approveNow ? 'Approve waiver' : 'Request waiver'}
          </Button>
        </>
      }
    >
      <p className="subtle">
        Waivers are SHA-256 sealed, chained in an append-only ledger and expire automatically. If {issueKey} changes materially after approval, the waiver is voided.
      </p>
      <fieldset className="stack g8" style={{ border: 0, padding: 0, margin: 0 }}>
        <legend className="label" style={{ marginBottom: 8 }}>
          Blockers to waive
        </legend>
        {blockers.map((b) => (
          <label key={b.id} className="check">
            <input
              type="checkbox"
              checked={selected.has(b.id)}
              onChange={(e) =>
                setSelected((prev) => {
                  const next = new Set(prev);
                  if (e.target.checked) next.add(b.id);
                  else next.delete(b.id);
                  return next;
                })
              }
            />
            <span className="stack g4">
              <span style={{ fontWeight: 500 }}>{b.title}</span>
              <span className="subtlest mono">{b.id}</span>
            </span>
          </label>
        ))}
      </fieldset>
      <div className="field">
        <label htmlFor="br-justification">Justification</label>
        <textarea id="br-justification" className="textarea" value={justification} maxLength={2000} onChange={(e) => setJustification(e.target.value)} placeholder="Why is shipping despite these blockers acceptable? Include mitigation and rollback." />
        <span className={`helper${justification && tooShort ? ' error' : ''}`}>{justification.trim().length}/2000 · at least 20 characters</span>
      </div>
      <div className="field">
        <label htmlFor="br-expiry">Expires after</label>
        <select id="br-expiry" className="select" value={hours} onChange={(e) => setHours(Number(e.target.value))}>
          <option value={4}>4 hours</option>
          <option value={24}>1 day</option>
          <option value={48}>2 days</option>
          <option value={168}>1 week</option>
          <option value={720}>30 days (maximum)</option>
        </select>
      </div>
      {isAdmin ? (
        <label className="check">
          <input type="checkbox" checked={approveNow} onChange={(e) => setApproveNow(e.target.checked)} />
          <span className="stack g4">
            <span>Approve immediately (I am accountable)</span>
            <span className="helper">Recorded as self-approved for separation-of-duties reviews.</span>
          </span>
        </label>
      ) : null}
      {error ? <SectionMessage appearance="error">{error}</SectionMessage> : null}
    </Modal>
  );
}

export function WaiverList({ waivers, chain, canDecide, onChanged }: { waivers: WaiverView[]; chain?: ChainStatus; canDecide: boolean; onChanged: () => void }) {
  const [busy, setBusy] = useState<string>();
  const decide = async (waiverId: string, decision: 'APPROVED' | 'REJECTED' | 'REVOKED') => {
    setBusy(`${waiverId}:${decision}`);
    try {
      await call('waiver.decide', { waiverId, decision });
      notify('success', `Waiver ${decision.toLowerCase()}`, 'The ledger and the readiness score were updated.');
      onChanged();
    } catch (e) {
      notify('error', 'Could not update waiver', (e as Error).message);
    } finally {
      setBusy(undefined);
    }
  };
  return (
    <div className="stack g12">
      {chain ? (
        <div className="row g8">
          {chain.ok ? <ShieldCheck size={16} color="var(--br-success-text)" /> : <ShieldAlert size={16} color="var(--br-danger-text)" />}
          <span className={chain.ok ? 'subtle' : ''} style={chain.ok ? undefined : { color: 'var(--br-danger-text)', fontWeight: 653 }}>
            {chain.ok ? `Ledger intact · ${chain.length} entries · head ${shortHash(chain.head, 12)}` : `Ledger chain broken at ${chain.brokenAt}`}
          </span>
        </div>
      ) : null}
      {!waivers.length ? <Empty icon={<ShieldCheck size={24} />} title="No waivers">Blockers can be waived with a justification; agents can only request, never approve.</Empty> : null}
      {waivers.map((w) => (
        <article key={w.id} className="card flat stack g8" aria-label={`Waiver ${w.id}`}>
          <div className="row wrap between g8">
            <span className="row wrap g4">
              <Lozenge tone={STATUS_TONE[w.status]} bold={w.status === 'APPROVED'}>
                {w.status}
              </Lozenge>
              <Lozenge tone={VALIDITY[w.validity].tone}>{VALIDITY[w.validity].label}</Lozenge>
              {w.selfApproved ? <Lozenge tone="warning">Self-approved</Lozenge> : null}
            </span>
            <span className="subtlest">expires {relativeTime(w.expiresAt)}</span>
          </div>
          <p>{w.justification}</p>
          <div className="row wrap g12 subtlest">
            <span className="row g4">
              {w.requestedByType === 'agent' ? <Bot size={12} /> : <User size={12} />}
              {w.requestedByType === 'agent' ? `Agent: ${w.requesterAgent}` : 'Human request'} · {dateTime(w.createdAt)}
            </span>
            {w.approverName || w.approverAccountId ? (
              <span className="row g4">
                <CheckCircle2 size={12} /> decided by {w.approverName ?? 'a project admin'} · {dateTime(w.decidedAt)}
              </span>
            ) : null}
          </div>
          <div className="row wrap g4">
            {w.waivedEvidenceIds.map((id) => (
              <code key={id} className="badge">
                {id}
              </code>
            ))}
          </div>
          <div className="row wrap g12 subtlest mono">
            <span className="row g4" title={w.integrityHash}>
              <Fingerprint size={12} /> {shortHash(w.integrityHash, 16)}
            </span>
            <span className="row g4" title={w.chainHash}>
              <Link2 size={12} /> {shortHash(w.chainHash, 16)}
            </span>
          </div>
          {canDecide && (w.status === 'PENDING' || w.status === 'APPROVED') ? (
            <div className="row g8">
              {w.status === 'PENDING' ? (
                <>
                  <Button appearance="primary" compact loading={busy === `${w.id}:APPROVED`} onClick={() => decide(w.id, 'APPROVED')}>
                    Approve
                  </Button>
                  <Button compact loading={busy === `${w.id}:REJECTED`} onClick={() => decide(w.id, 'REJECTED')}>
                    Reject
                  </Button>
                </>
              ) : (
                <Button compact loading={busy === `${w.id}:REVOKED`} onClick={() => decide(w.id, 'REVOKED')}>
                  Revoke
                </Button>
              )}
            </div>
          ) : null}
        </article>
      ))}
    </div>
  );
}
