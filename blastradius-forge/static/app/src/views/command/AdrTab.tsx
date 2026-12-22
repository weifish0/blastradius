import { useState } from 'react';
import { BookOpen, Plus, RefreshCw, ScrollText, Snowflake, Trash2 } from 'lucide-react';
import type { AdrRule, FreezeWindow, RegistryEntry, Severity } from '../../lib/types';
import { call, notify, openUrl } from '../../lib/bridge';
import { dateTime, plural, relativeTime } from '../../lib/format';
import { useAsync } from '../../lib/useAsync';
import { Button, Empty, Lozenge, Modal, SectionMessage, Skeleton, Toggle } from '../../components/ui';

interface Overview {
  registry: RegistryEntry[];
  rules: AdrRule[];
  freezes: FreezeWindow[];
  concepts: { id: string; label: string; conflictsWith: string[] }[];
  now: number;
}

const FORCE_TONE: Record<string, 'danger' | 'warning' | 'info' | 'neutral'> = { MUST: 'info', MUST_NOT: 'danger', SHOULD: 'neutral', SHOULD_NOT: 'warning' };

export function AdrTab({ projectKey, isAdmin }: { projectKey: string; isAdmin: boolean }) {
  const state = useAsync(() => call<Overview>('adr.overview'), []);
  const [reindexing, setReindexing] = useState(false);
  const [ruleOpen, setRuleOpen] = useState(false);
  const [freezeOpen, setFreezeOpen] = useState(false);
  const o = state.data;

  const mutate = async (fn: string, payload: Record<string, unknown>, ok: string) => {
    try {
      await call(fn, payload);
      notify('success', ok);
      await state.reload();
    } catch (e) {
      notify('error', 'Change not saved', (e as Error).message);
    }
  };

  if (!o) return state.error ? <SectionMessage appearance="error">{state.error.message}</SectionMessage> : <Skeleton height={320} />;
  const adrs = o.registry.filter((r) => r.kind === 'adr');
  const pms = o.registry.filter((r) => r.kind === 'postmortem');

  return (
    <div className="stack g24">
      {!isAdmin ? <SectionMessage appearance="info">You can view the registry. Project administrators manage freeze windows and policy rules.</SectionMessage> : null}

      <section className="stack g12" aria-labelledby="freeze-h">
        <div className="row between">
          <h3 id="freeze-h" className="row g8">
            <Snowflake size={18} /> Change-freeze windows
          </h3>
          {isAdmin ? (
            <Button onClick={() => setFreezeOpen(true)}>
              <Plus size={14} /> Add freeze
            </Button>
          ) : null}
        </div>
        {o.freezes.length ? (
          <div className="grid cols-2">
            {o.freezes.map((f) => {
              const active = o.now >= f.startsAt && o.now <= f.endsAt;
              const past = o.now > f.endsAt;
              return (
                <article key={f.id} className="card flat stack g8">
                  <div className="row between">
                    <span className="row g8">
                      <h4>{f.name}</h4>
                      <Lozenge tone={active ? 'danger' : past ? 'neutral' : 'warning'} bold={active}>
                        {active ? 'In effect' : past ? 'Ended' : `Starts ${relativeTime(f.startsAt, o.now)}`}
                      </Lozenge>
                      <Lozenge tone={f.enforcement === 'hard' ? 'danger' : 'warning'}>{f.enforcement}</Lozenge>
                      {f.isDemo ? <Lozenge tone="discovery">demo</Lozenge> : null}
                    </span>
                    {isAdmin ? (
                      <Button appearance="subtle" iconOnly aria-label={`Delete ${f.name}`} onClick={() => void mutate('freeze.delete', { id: f.id }, 'Freeze deleted')}>
                        <Trash2 size={14} />
                      </Button>
                    ) : null}
                  </div>
                  <span className="subtle">{f.reason}</span>
                  <span className="subtlest">
                    {dateTime(f.startsAt)} → {dateTime(f.endsAt)} · projects: {f.projectKeys.join(', ') || 'all'} · services: {f.services.join(', ') || 'all'}
                  </span>
                </article>
              );
            })}
          </div>
        ) : (
          <span className="subtle">No freeze windows. Hard freezes block shipping; soft freezes add caution.</span>
        )}
      </section>

      <section className="stack g12" aria-labelledby="adr-h">
        <div className="row between">
          <h3 id="adr-h" className="row g8">
            <BookOpen size={18} /> Living ADR registry
          </h3>
          <Button
            loading={reindexing}
            onClick={async () => {
              setReindexing(true);
              try {
                const r = await call<{ indexed: number; adrs: number; postmortems: number }>('adr.reindex');
                notify('success', `Indexed ${r.indexed} pages`, `${r.adrs} ADRs, ${r.postmortems} postmortems`);
                await state.reload();
              } catch (e) {
                notify('error', 'Re-index failed', (e as Error).message);
              } finally {
                setReindexing(false);
              }
            }}
          >
            <RefreshCw size={14} /> Re-index Confluence
          </Button>
        </div>
        <p className="subtle">ADRs are re-indexed automatically whenever a Confluence page is created or edited. RFC-2119 statements become enforceable constraints; superseded ADRs are ignored.</p>
        {adrs.length ? (
          <div className="stack g8">
            {adrs.map((r) => (
              <details key={r.pageId} className="card flat">
                <summary className="row wrap g8" style={{ cursor: 'pointer', listStyle: 'none' }}>
                  <span style={{ fontWeight: 653 }}>{r.title}</span>
                  <Lozenge tone={r.status === 'accepted' ? 'success' : r.status === 'superseded' || r.status === 'deprecated' ? 'neutral' : 'info'}>{r.status}</Lozenge>
                  <span className="subtlest">{plural(r.constraintCount, 'constraint')} · indexed {relativeTime(r.indexedAt)}</span>
                  <Button appearance="subtle" compact onClick={(e) => { e.preventDefault(); void openUrl(r.url); }}>
                    Open
                  </Button>
                </summary>
                <ul className="stack g8" style={{ listStyle: 'none', padding: 0, margin: '12px 0 0' }}>
                  {r.constraints.map((c, i) => (
                    <li key={i} className="row top g8">
                      <Lozenge tone={FORCE_TONE[c.force] ?? 'neutral'}>{c.force.replace('_', ' ')}</Lozenge>
                      <span className="grow">
                        {c.sentence} <span className="subtlest">({c.section} · {c.concepts.join(', ')})</span>
                      </span>
                    </li>
                  ))}
                </ul>
              </details>
            ))}
          </div>
        ) : (
          <Empty icon={<BookOpen size={24} />} title="No ADRs indexed yet">
            Label Confluence pages with <code>adr</code> (or title them “ADR-123: …”) and click Re-index.
          </Empty>
        )}
        {pms.length ? (
          <div className="stack g4">
            <span className="section-title">
              <ScrollText size={14} /> Postmortems tracked ({pms.length})
            </span>
            {pms.map((p) => (
              <span key={p.pageId} className="row g8">
                <button type="button" className="btn subtle compact" onClick={() => void openUrl(p.url)}>
                  {p.title}
                </button>
                <span className="subtlest">indexed {relativeTime(p.indexedAt)}</span>
              </span>
            ))}
          </div>
        ) : null}
      </section>

      <section className="stack g12" aria-labelledby="rules-h">
        <div className="row between">
          <h3 id="rules-h">Org policy rules</h3>
          {isAdmin ? (
            <Button onClick={() => setRuleOpen(true)}>
              <Plus size={14} /> Add rule
            </Button>
          ) : null}
        </div>
        <div className="card flat" style={{ padding: 0, overflowX: 'auto' }}>
          <table className="table">
            <thead>
              <tr>
                <th>Enabled</th>
                <th>Rule</th>
                <th>Flags changes that mention</th>
                <th>Severity</th>
                <th aria-label="Actions" />
              </tr>
            </thead>
            <tbody>
              {o.rules.map((r) => (
                <tr key={r.id}>
                  <td>
                    <Toggle checked={r.enabled} disabled={!isAdmin} label={`Enable ${r.name}`} onChange={(v) => void mutate('adr.rule.save', { rule: { ...r, enabled: v } }, v ? 'Rule enabled' : 'Rule disabled')} />
                  </td>
                  <td>
                    <div className="stack" style={{ gap: 0 }}>
                      <span style={{ fontWeight: 500 }}>
                        {r.name} {r.source === 'builtin' ? <Lozenge>built-in</Lozenge> : null}
                      </span>
                      <span className="subtlest">{r.description}</span>
                    </div>
                  </td>
                  <td className="subtle">{r.conflictsWith.map((c) => o.concepts.find((x) => x.id === c)?.label ?? c).join(', ')}</td>
                  <td>
                    <Lozenge tone={r.severity === 'critical' ? 'danger' : r.severity === 'high' || r.severity === 'medium' ? 'warning' : 'neutral'}>{r.severity}</Lozenge>
                  </td>
                  <td>
                    {isAdmin && r.source !== 'builtin' ? (
                      <Button appearance="subtle" iconOnly aria-label={`Delete ${r.name}`} onClick={() => void mutate('adr.rule.delete', { id: r.id }, 'Rule deleted')}>
                        <Trash2 size={14} />
                      </Button>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {ruleOpen ? <RuleModal concepts={o.concepts} onClose={() => setRuleOpen(false)} onSave={async (rule) => { await mutate('adr.rule.save', { rule }, 'Rule saved'); setRuleOpen(false); }} /> : null}
      {freezeOpen ? <FreezeModal projectKey={projectKey} onClose={() => setFreezeOpen(false)} onSave={async (freeze) => { await mutate('freeze.save', { freeze }, 'Freeze window saved'); setFreezeOpen(false); }} /> : null}
    </div>
  );
}

function RuleModal({ concepts, onClose, onSave }: { concepts: Overview['concepts']; onClose: () => void; onSave: (r: Record<string, unknown>) => Promise<void> }) {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [conflicts, setConflicts] = useState<string[]>([]);
  const [keywords, setKeywords] = useState('');
  const [severity, setSeverity] = useState<Severity>('high');
  const [busy, setBusy] = useState(false);
  const all = [...conflicts, ...keywords.split(',').map((k) => k.trim()).filter(Boolean)];
  return (
    <Modal
      title="Add policy rule"
      onClose={onClose}
      footer={
        <>
          <Button appearance="subtle" onClick={onClose}>Cancel</Button>
          <Button appearance="primary" loading={busy} disabled={name.trim().length < 3 || !all.length} onClick={async () => { setBusy(true); await onSave({ name, description, conflictsWith: all, severity }); setBusy(false); }}>
            Save rule
          </Button>
        </>
      }
    >
      <div className="field">
        <label htmlFor="rule-name">Name</label>
        <input id="rule-name" className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="No direct calls to the mainframe" />
      </div>
      <div className="field">
        <label htmlFor="rule-desc">Why (shown in evidence)</label>
        <input id="rule-desc" className="input" value={description} onChange={(e) => setDescription(e.target.value)} />
      </div>
      <div className="field">
        <label htmlFor="rule-concepts">Architecture concepts that violate it</label>
        <select id="rule-concepts" className="select" multiple size={6} value={conflicts} onChange={(e) => setConflicts([...e.target.selectedOptions].map((o) => o.value))}>
          {concepts.map((c) => (
            <option key={c.id} value={c.id}>
              {c.label}
            </option>
          ))}
        </select>
        <span className="helper">Concepts match synonyms, e.g. “Kafka”, “queue” and “event-driven” all mean async processing.</span>
      </div>
      <div className="field">
        <label htmlFor="rule-kw">Extra keywords (comma-separated)</label>
        <input id="rule-kw" className="input" value={keywords} onChange={(e) => setKeywords(e.target.value)} placeholder="mainframe, legacy-billing" />
      </div>
      <div className="field">
        <label htmlFor="rule-sev">Severity</label>
        <select id="rule-sev" className="select" value={severity} onChange={(e) => setSeverity(e.target.value as Severity)}>
          <option value="critical">Critical (blocks shipping)</option>
          <option value="high">High</option>
          <option value="medium">Medium</option>
          <option value="low">Low</option>
        </select>
      </div>
    </Modal>
  );
}

const toLocalInput = (ms: number) => new Date(ms - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 16);

function FreezeModal({ projectKey, onClose, onSave }: { projectKey: string; onClose: () => void; onSave: (f: Record<string, unknown>) => Promise<void> }) {
  const [name, setName] = useState('');
  const [start, setStart] = useState(() => toLocalInput(Date.now() + 86_400_000));
  const [end, setEnd] = useState(() => toLocalInput(Date.now() + 8 * 86_400_000));
  const [enforcement, setEnforcement] = useState<'hard' | 'soft'>('hard');
  const [services, setServices] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const startMs = new Date(start).getTime();
  const endMs = new Date(end).getTime();
  const invalid = name.trim().length < 3 || !(endMs > startMs);
  return (
    <Modal
      title="Add change-freeze window"
      icon={<Snowflake size={20} />}
      onClose={onClose}
      footer={
        <>
          <Button appearance="subtle" onClick={onClose}>Cancel</Button>
          <Button appearance="primary" loading={busy} disabled={invalid} onClick={async () => { setBusy(true); await onSave({ name, startsAt: startMs, endsAt: endMs, enforcement, services, reason, projectKeys: [projectKey] }); setBusy(false); }}>
            Save freeze
          </Button>
        </>
      }
    >
      <div className="field">
        <label htmlFor="fz-name">Name</label>
        <input id="fz-name" className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="Year-end payments freeze" />
      </div>
      <div className="grid cols-2">
        <div className="field">
          <label htmlFor="fz-start">Starts</label>
          <input id="fz-start" type="datetime-local" className="input" value={start} onChange={(e) => setStart(e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="fz-end">Ends</label>
          <input id="fz-end" type="datetime-local" className="input" value={end} onChange={(e) => setEnd(e.target.value)} />
        </div>
      </div>
      {!(endMs > startMs) ? <span className="helper error">The freeze must end after it starts.</span> : null}
      <div className="field">
        <label htmlFor="fz-enf">Enforcement</label>
        <select id="fz-enf" className="select" value={enforcement} onChange={(e) => setEnforcement(e.target.value as 'hard' | 'soft')}>
          <option value="hard">Hard — blocks shipping without a waiver</option>
          <option value="soft">Soft — ship with caution</option>
        </select>
      </div>
      <div className="field">
        <label htmlFor="fz-svc">Services (comma-separated, empty = whole project {projectKey})</label>
        <input id="fz-svc" className="input" value={services} onChange={(e) => setServices(e.target.value)} placeholder="payments-ledger, settlement" />
      </div>
      <div className="field">
        <label htmlFor="fz-reason">Reason</label>
        <input id="fz-reason" className="input" value={reason} onChange={(e) => setReason(e.target.value)} />
      </div>
    </Modal>
  );
}
