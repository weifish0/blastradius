/** Confluence macro: "BlastRadius Live Readiness" card for release pages. */
import { useState } from 'react';
import { ExternalLink, Link2, RefreshCw } from 'lucide-react';
import type { Assessment, AssessmentHistoryPoint, Severity } from '../lib/types';
import { call, notify, openUrl } from '../lib/bridge';
import { plural, relativeTime, SEVERITY_META, VERDICT_META } from '../lib/format';
import { useAsync } from '../lib/useAsync';
import { Gauge } from '../components/Gauge';
import { Sparkline } from '../components/Sparkline';
import { Button, Lozenge, SectionMessage, Skeleton } from '../components/ui';

type Resolved = { bound: false } | { bound: true; issueKey: string; assessment: Assessment; cached: boolean; history: AssessmentHistoryPoint[] };

export function MacroCard({ contentId, localId, pageTitle }: { contentId?: string; localId?: string; pageTitle?: string }) {
  const state = useAsync(() => call<Resolved>('macro.resolve', { contentId, localId, pageTitle }), [contentId, localId]);
  const [key, setKey] = useState('');
  const [binding, setBinding] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const d = state.data;

  if (state.loading && !d) return <Skeleton height={120} />;
  if (state.error) return <SectionMessage appearance="error" title="Readiness unavailable">{state.error.message}</SectionMessage>;
  if (!d || !d.bound) {
    return (
      <div className="card flat stack g8" style={{ margin: 4 }}>
        <h4>BlastRadius Live Readiness</h4>
        <span className="subtle">Bind this card to a Jira issue. Tip: put the issue key in the page title and it binds automatically.</span>
        <form
          className="row g8"
          onSubmit={async (e) => {
            e.preventDefault();
            setBinding(true);
            try {
              await call('macro.bind', { contentId, localId, issueKey: key.trim().toUpperCase() });
              await state.reload();
            } catch (err) {
              notify('error', 'Could not bind', (err as Error).message);
            } finally {
              setBinding(false);
            }
          }}
        >
          <input className="input" style={{ width: 160 }} placeholder="PAY-142" aria-label="Issue key" value={key} onChange={(e) => setKey(e.target.value)} />
          <Button appearance="primary" type="submit" loading={binding} disabled={!key.trim()}>
            <Link2 size={14} /> Bind
          </Button>
        </form>
      </div>
    );
  }

  const a = d.assessment;
  const meta = VERDICT_META[a.verdict];
  // Blockers first; otherwise the risks that still cost points, most severe first.
  const rank: Record<Severity, number> = { critical: 0, high: 1, medium: 2, low: 3, info: 4 };
  const highlights = (a.blockers.length ? a.blockers : a.evidence.filter((e) => e.deduction > 0 && !e.waived).sort((x, y) => rank[x.severity] - rank[y.severity])).slice(0, 3);
  return (
    <div className="card flat stack g12" style={{ margin: 4 }} aria-label={`Live readiness for ${a.issueKey}`}>
      <div className="row top g16">
        <Gauge score={a.score} verdict={a.verdict} size={88} />
        <div className="stack g4 grow" style={{ minWidth: 0 }}>
          <div className="row between g8">
            <div className="row g8" style={{ minWidth: 0 }}>
              <Lozenge tone={meta.tone} bold>
                {meta.decision}
              </Lozenge>
              <span style={{ fontWeight: 653 }}>{a.issueKey}</span>
              <span className="subtle truncate">{a.issueSummary}</span>
            </div>
            <div className="row g4" style={{ flexShrink: 0 }}>
              <Button
                appearance="subtle"
                iconOnly
                aria-label="Refresh"
                title="Re-assess now"
                loading={refreshing}
                onClick={async () => {
                  setRefreshing(true);
                  try {
                    await call('assessment.scan', { issueKey: a.issueKey });
                    await state.reload();
                  } catch (err) {
                    notify('error', 'Re-assessment failed', (err as Error).message);
                  } finally {
                    setRefreshing(false);
                  }
                }}
              >
                <RefreshCw size={14} />
              </Button>
              <Button appearance="subtle" iconOnly aria-label={`Open ${a.issueKey}`} title={`Open ${a.issueKey} in Jira`} onClick={() => void openUrl(a.issueUrl)}>
                <ExternalLink size={14} />
              </Button>
            </div>
          </div>
          <span>{a.verdictReason}</span>
          <div className="row g8 subtlest wrap">
            {d.history.length > 1 ? <Sparkline values={d.history.map((h) => h.score)} /> : null}
            <span>updated {relativeTime(a.assessedAt)}</span>
            <span>· {plural(a.graph.stats.downstreamIssues, 'downstream item')}</span>
            <span>· {plural(a.graph.stats.teamsAffected, 'team')}</span>
          </div>
        </div>
      </div>
      {highlights.length ? (
        <ul className="stack g4" style={{ margin: 0, padding: 0, listStyle: 'none' }}>
          {highlights.map((e) => (
            <li key={e.id} className="row g8 top">
              <Lozenge tone={SEVERITY_META[e.severity].tone}>{e.blocking ? 'Blocker' : SEVERITY_META[e.severity].label}</Lozenge>
              <span style={{ minWidth: 0 }}>
                <span style={{ fontWeight: 500 }}>{e.title}</span>
                {e.citation ? <span className="subtlest"> — {e.citation}</span> : null}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
