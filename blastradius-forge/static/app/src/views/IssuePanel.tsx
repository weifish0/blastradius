/** Jira issue panel: "BlastRadius Pre-Flight". */
import { useMemo, useState } from 'react';
import { Bot, ExternalLink, FileText, History, Network, RefreshCw, ShieldAlert, Sparkles, Activity, ListChecks } from 'lucide-react';
import type { Assessment, AssessmentHistoryPoint, BriefRecord, BriefResult, ChainStatus, McpAuditEntry, WaiverView } from '../lib/types';
import { askReleaseOfficer, call, notify, openUrl } from '../lib/bridge';
import { dateTime, plural, relativeTime, shortHash, VERDICT_META } from '../lib/format';
import { useAsync } from '../lib/useAsync';
import { Gauge } from '../components/Gauge';
import { PillarBars } from '../components/PillarBars';
import { EvidenceCard } from '../components/EvidenceCard';
import { BlastGraph } from '../components/BlastGraph';
import { SourcesBar } from '../components/SourcesBar';
import { Sparkline } from '../components/Sparkline';
import { WaiverList, WaiverRequestModal } from '../components/Waivers';
import { Button, Lozenge, SectionMessage, Skeleton, Tabs } from '../components/ui';

interface PanelData {
  assessment: Assessment;
  cached: boolean;
  history: AssessmentHistoryPoint[];
  waivers: WaiverView[];
  chain: ChainStatus;
  audit: McpAuditEntry[];
  brief: BriefRecord | null;
}

type Tab = 'overview' | 'graph' | 'waivers' | 'sources';

export function IssuePanel({ issueKey, isAdmin }: { issueKey: string; isAdmin: boolean }) {
  const state = useAsync(() => call<PanelData>('assessment.get', { issueKey }), [issueKey]);
  const [tab, setTab] = useState<Tab>('overview');
  const [focusNode, setFocusNode] = useState<string>();
  const [scanning, setScanning] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [waiverOpen, setWaiverOpen] = useState(false);
  const [showAllRisks, setShowAllRisks] = useState(false);

  const rescan = async () => {
    setScanning(true);
    try {
      state.setData(await call<PanelData>('assessment.scan', { issueKey }));
      notify('success', 'Re-scanned', 'Context collected live from Jira, Confluence, incidents and Teamwork Graph.');
    } catch (e) {
      notify('error', 'Scan failed', (e as Error).message);
    } finally {
      setScanning(false);
    }
  };

  const publish = async () => {
    setPublishing(true);
    try {
      const r = await call<BriefResult>('brief.publish', { issueKey });
      notify('success', r.created ? 'Go/No-Go brief published' : `Go/No-Go brief updated (v${r.version})`, r.warnings.join(' ') || 'Linked from this issue.');
      await state.reload();
      void openUrl(r.url);
    } catch (e) {
      notify('error', 'Could not publish the brief', (e as Error).message);
    } finally {
      setPublishing(false);
    }
  };

  const d = state.data;
  const a = d?.assessment;
  const risks = useMemo(() => (a ? a.evidence.filter((e) => !e.blocking && e.severity !== 'info') : []), [a]);
  const positives = useMemo(() => (a ? a.evidence.filter((e) => e.severity === 'info') : []), [a]);

  if (state.loading && !d) {
    return (
      <div className="panel-root stack g16" aria-busy>
        <div className="row g16">
          <Skeleton height={112} width={112} />
          <div className="stack g8 grow">
            <Skeleton height={20} width="40%" />
            <Skeleton height={16} width="80%" />
            <Skeleton height={16} width="60%" />
          </div>
        </div>
        <span className="subtlest">Collecting context from Jira, Confluence, incidents and Teamwork Graph…</span>
      </div>
    );
  }
  if (state.error || !d || !a) {
    return (
      <div className="panel-root">
        <SectionMessage appearance="error" title="BlastRadius could not assess this issue" actions={<Button onClick={() => void state.reload()}>Try again</Button>}>
          {state.error?.message ?? 'Unknown error'}
        </SectionMessage>
      </div>
    );
  }

  const meta = VERDICT_META[a.verdict];
  const pending = d.waivers.filter((w) => w.status === 'PENDING').length;

  return (
    <div className="panel-root stack g16">
      <section className="row top g16 wrap" aria-label="Verdict">
        <Gauge score={a.score} verdict={a.verdict} size={112} />
        <div className="stack g8" style={{ flex: '1 1 240px', minWidth: 0 }}>
          <div className="row wrap g8">
            <Lozenge tone={meta.tone} bold>
              {meta.label}
            </Lozenge>
            <span style={{ fontWeight: 653 }}>{meta.decision}</span>
            {d.cached ? (
              <Lozenge title="Served from the cached assessment; re-scan for live context">cached</Lozenge>
            ) : (
              <Lozenge tone="success" title="Context collected live">
                live
              </Lozenge>
            )}
          </div>
          <p>{a.verdictReason}</p>
          <div className="row wrap g8 subtlest">
            <span>Assessed {relativeTime(a.assessedAt)}</span>
            <span>· {plural(a.graph.stats.downstreamIssues, 'downstream item')}</span>
            <span>· {plural(a.graph.stats.teamsAffected, 'team')}</span>
            {a.fixVersions.length ? <span>· {a.fixVersions.join(', ')}</span> : null}
          </div>
          <PreflightBadge a={a} />
        </div>
      </section>

      <div className="row wrap g8">
        <Button appearance="primary" loading={scanning} onClick={rescan}>
          <RefreshCw size={14} /> Re-scan
        </Button>
        {a.blockers.length ? (
          <Button onClick={() => setWaiverOpen(true)}>
            <ShieldAlert size={14} /> Request waiver
          </Button>
        ) : null}
        <Button loading={publishing} onClick={publish}>
          <FileText size={14} /> {d.brief ? 'Update brief' : 'Publish Go/No-Go brief'}
        </Button>
        <Button
          appearance="discovery"
          onClick={async () => {
            const ok = await askReleaseOfficer(`Should ${issueKey} ship? Explain the blockers, the blast radius and what would make it safe.`);
            if (!ok) notify('info', 'Rovo is not available', 'Enable Rovo on this site to chat with the BlastRadius Release Officer agent.');
          }}
        >
          <Sparkles size={14} /> Ask Release Officer
        </Button>
        {d.brief ? (
          <Button appearance="subtle" onClick={() => void openUrl(d.brief!.url)}>
            Brief v{d.brief.version} <ExternalLink size={12} />
          </Button>
        ) : null}
      </div>

      <div>
        <Tabs<Tab>
          label="Pre-flight sections"
          value={tab}
          onChange={setTab}
          tabs={[
            { id: 'overview', label: 'Overview', icon: <ListChecks size={14} />, badge: a.blockers.length ? <span className="badge" style={{ background: 'var(--br-danger-bg)', color: 'var(--br-danger-text)' }}>{a.blockers.length}</span> : undefined },
            { id: 'graph', label: 'Blast radius', icon: <Network size={14} /> },
            { id: 'waivers', label: 'Waivers', icon: <ShieldAlert size={14} />, badge: d.waivers.length ? <span className="badge">{pending ? `${pending} pending` : d.waivers.length}</span> : undefined },
            { id: 'sources', label: 'Sources & history', icon: <History size={14} /> },
          ]}
        />

        {tab === 'overview' ? (
          <div id="panel-overview" role="tabpanel" aria-labelledby="tab-overview" className="stack g16">
            {a.blockers.length ? (
              <div className="stack g8">
                <SectionMessage appearance="error" title={`${plural(a.blockers.length, 'blocker')} must be resolved or waived`}>
                  Coding agents calling <code>check_ship_confidence</code> are told to stop until these are cleared.
                </SectionMessage>
                {a.blockers.map((e) => (
                  <EvidenceCard key={e.id} e={e} onFocusNode={(id) => { setFocusNode(id); setTab('graph'); }} />
                ))}
              </div>
            ) : (
              <SectionMessage appearance={a.verdict === 'SAFE_TO_SHIP' ? 'success' : 'warning'} title={a.verdict === 'SAFE_TO_SHIP' ? 'No blockers' : 'No blockers, but risks to mitigate'}>
                {a.waiversApplied.length ? `${plural(a.waiversApplied.length, 'waiver')} applied. ` : ''}
                {a.verdict === 'SAFE_TO_SHIP' ? 'All five pillars are within the safe threshold.' : 'Mitigate the risks below and mention them in the PR description.'}
              </SectionMessage>
            )}
            <div className="grid cols-2">
              <div className="card flat stack g12">
                <span className="section-title">
                  <Activity size={14} /> Five pillars
                </span>
                <PillarBars pillars={a.pillars} />
              </div>
              <div className="card flat stack g12">
                <span className="section-title">Risks to mitigate ({risks.length})</span>
                {risks.length ? (
                  <div className="stack g8">
                    {(showAllRisks ? risks : risks.slice(0, 3)).map((e) => (
                      <EvidenceCard key={e.id} e={e} onFocusNode={(id) => { setFocusNode(id); setTab('graph'); }} />
                    ))}
                    {risks.length > 3 ? (
                      <Button appearance="subtle" onClick={() => setShowAllRisks((v) => !v)}>
                        {showAllRisks ? 'Show fewer' : `Show all ${risks.length}`}
                      </Button>
                    ) : null}
                  </div>
                ) : (
                  <span className="subtle">Nothing beyond the blockers.</span>
                )}
                {positives.length ? (
                  <div className="stack g8">
                    <span className="section-title">Working in your favour</span>
                    {positives.map((e) => (
                      <EvidenceCard key={e.id} e={e} />
                    ))}
                  </div>
                ) : null}
              </div>
            </div>
          </div>
        ) : null}

        {tab === 'graph' ? (
          <div id="panel-graph" role="tabpanel" aria-labelledby="tab-graph">
            <BlastGraph graph={a.graph} evidence={a.evidence} height={460} focusNodeId={focusNode} />
          </div>
        ) : null}

        {tab === 'waivers' ? (
          <div id="panel-waivers" role="tabpanel" aria-labelledby="tab-waivers" className="stack g12">
            {a.blockers.length ? (
              <Button onClick={() => setWaiverOpen(true)} style={{ alignSelf: 'flex-start' }}>
                <ShieldAlert size={14} /> Request waiver
              </Button>
            ) : null}
            <WaiverList waivers={d.waivers} chain={d.chain} canDecide={isAdmin} onChanged={() => void rescan()} />
          </div>
        ) : null}

        {tab === 'sources' ? (
          <div id="panel-sources" role="tabpanel" aria-labelledby="tab-sources" className="stack g16">
            <div className="card flat stack g8">
              <span className="section-title">Context sources</span>
              <SourcesBar sources={a.sources} />
            </div>
            <div className="grid cols-2">
              <div className="card flat stack g8">
                <span className="section-title">Score history</span>
                <div className="row g12">
                  <Sparkline values={d.history.map((h) => h.score)} width={180} height={40} />
                  <span className="subtlest">{plural(d.history.length, 'assessment')}</span>
                </div>
                <ul className="stack g4" style={{ listStyle: 'none', padding: 0, margin: 0 }}>
                  {d.history
                    .slice(-5)
                    .reverse()
                    .map((h) => (
                      <li key={`${h.assessedAt}-${h.trigger}`} className="row between subtle" style={{ fontSize: 12 }}>
                        <span>{dateTime(h.assessedAt)}</span>
                        <span>{h.trigger}</span>
                        <span style={{ fontWeight: 653 }}>{h.score}</span>
                      </li>
                    ))}
                </ul>
              </div>
              <div className="card flat stack g8">
                <span className="section-title">
                  <Bot size={14} /> AI agent activity
                </span>
                {d.audit.length ? (
                  <ul className="stack g8" style={{ listStyle: 'none', padding: 0, margin: 0 }}>
                    {d.audit.slice(0, 6).map((x) => (
                      <li key={x.id} className="stack" style={{ gap: 0 }}>
                        <span className="row g4">
                          <Lozenge tone={x.decision === 'BLOCKED' ? 'danger' : x.decision === 'WARNED' ? 'warning' : 'success'}>{x.decision}</Lozenge>
                          <span style={{ fontWeight: 500 }}>{x.agentName}</span>
                          <code className="subtlest">{x.tool}</code>
                        </span>
                        <span className="subtlest">{relativeTime(x.createdAt)} · {x.latencyMs} ms{x.isDemo ? ' · demo seed' : ''}</span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <span className="subtle">No coding agent has checked this issue yet. Connect Claude Code, Cursor or Rovo Dev via the BlastRadius MCP server.</span>
                )}
              </div>
            </div>
            <span className="subtlest mono" title={a.fingerprint}>
              engine {a.engineVersion} · fingerprint {shortHash(a.fingerprint, 16)} · deterministic: same context ⇒ same score
            </span>
          </div>
        ) : null}
      </div>

      {waiverOpen ? (
        <WaiverRequestModal
          issueKey={issueKey}
          blockers={a.blockers}
          isAdmin={isAdmin}
          onClose={() => setWaiverOpen(false)}
          onDone={() => {
            setWaiverOpen(false);
            setTab('waivers');
            void rescan();
          }}
        />
      ) : null}
    </div>
  );
}

function PreflightBadge({ a }: { a: Assessment }) {
  if (a.preflight.checked) {
    return (
      <span className="row wrap g4">
        <Lozenge tone="discovery">
          <Bot size={10} aria-hidden /> AI pre-flight
        </Lozenge>
        <span className="subtlest">
          {a.preflight.agentName} checked {relativeTime(a.preflight.lastCheckedAt)} → {a.preflight.verdict} · {plural(a.preflight.callCount, 'call')}
        </span>
      </span>
    );
  }
  return (
    <span className="row wrap g4">
      <Lozenge>
        <Bot size={10} aria-hidden /> No AI pre-flight yet
      </Lozenge>
      <span className="subtlest">Agents call check_ship_confidence over MCP before writing code.</span>
    </span>
  );
}
