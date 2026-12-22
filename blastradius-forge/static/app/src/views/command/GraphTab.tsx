import { useState } from 'react';
import { Network, RefreshCw } from 'lucide-react';
import type { Assessment } from '../../lib/types';
import { call, notify } from '../../lib/bridge';
import { relativeTime, VERDICT_META } from '../../lib/format';
import { useAsync } from '../../lib/useAsync';
import { BlastGraph } from '../../components/BlastGraph';
import { Gauge } from '../../components/Gauge';
import { Button, Empty, Lozenge, SectionMessage, Skeleton } from '../../components/ui';

export function GraphTab({ issueKey, candidates, onPick }: { issueKey?: string; candidates: { key: string; summary: string; score?: number }[]; onPick: (key: string) => void }) {
  const [input, setInput] = useState(issueKey ?? '');
  // Reset the input when the parent picks another issue (state adjustment during render, no effect).
  const [shownKey, setShownKey] = useState(issueKey);
  if (shownKey !== issueKey) {
    setShownKey(issueKey);
    setInput(issueKey ?? '');
  }
  const state = useAsync(() => call<{ assessment: Assessment; cached: boolean }>('graph.get', { issueKey }), [issueKey], Boolean(issueKey));
  const [rescanning, setRescanning] = useState(false);
  const a = state.data?.assessment;

  return (
    <div className="stack g16">
      <div className="row wrap g8">
        <form
          className="row g8"
          onSubmit={(e) => {
            e.preventDefault();
            if (input.trim()) onPick(input.trim().toUpperCase());
          }}
        >
          <input className="input" style={{ width: 160 }} aria-label="Issue key" placeholder="e.g. PAY-142" value={input} onChange={(e) => setInput(e.target.value)} />
          <Button appearance="primary" type="submit">
            Map blast radius
          </Button>
        </form>
        {candidates.length ? (
          <select className="select" style={{ width: 340 }} aria-label="Pick an assessed issue" value={issueKey ?? ''} onChange={(e) => e.target.value && onPick(e.target.value)}>
            <option value="">Pick an assessed issue…</option>
            {candidates.map((c) => (
              <option key={c.key} value={c.key}>
                {c.key} · {c.summary.slice(0, 48)}
                {c.score !== undefined ? ` (${c.score})` : ''}
              </option>
            ))}
          </select>
        ) : null}
      </div>
      {!issueKey ? (
        <Empty icon={<Network size={32} color="var(--br-text-subtlest)" />} title="Map the blast radius of any change">
          Pick an issue to see every downstream work item, team, goal, incident, ADR and freeze it touches — and the critical risk paths between them.
        </Empty>
      ) : state.loading && !a ? (
        <Skeleton height={560} />
      ) : state.error ? (
        <SectionMessage appearance="error" title={`Could not map ${issueKey}`}>
          {state.error.message}
        </SectionMessage>
      ) : a ? (
        <div className="stack g12">
          <div className="row wrap g16">
            <Gauge score={a.score} verdict={a.verdict} size={72} />
            <div className="stack g4 grow">
              <div className="row g8 wrap">
                <h3>{a.issueKey}</h3>
                <span className="subtle truncate">{a.issueSummary}</span>
              </div>
              <div className="row g8 wrap">
                <Lozenge tone={VERDICT_META[a.verdict].tone} bold>
                  {VERDICT_META[a.verdict].label}
                </Lozenge>
                <span className="subtle">{a.verdictReason}</span>
              </div>
              <span className="subtlest">assessed {relativeTime(a.assessedAt)}{state.data?.cached ? ' · cached' : ''}</span>
            </div>
            <Button
              loading={rescanning}
              onClick={async () => {
                setRescanning(true);
                try {
                  const r = await call<{ assessment: Assessment }>('assessment.scan', { issueKey });
                  state.setData({ assessment: r.assessment, cached: false });
                } catch (e) {
                  notify('error', 'Re-scan failed', (e as Error).message);
                } finally {
                  setRescanning(false);
                }
              }}
            >
              <RefreshCw size={14} /> Re-scan
            </Button>
          </div>
          <BlastGraph graph={a.graph} evidence={a.evidence} height={620} />
        </div>
      ) : null}
    </div>
  );
}
