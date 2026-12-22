import { useState } from 'react';
import { Gauge as GaugeIcon, Network, RefreshCw, Scan } from 'lucide-react';
import type { ReadinessBoard } from '../../lib/types';
import { call, notify } from '../../lib/bridge';
import { relativeTime, VERDICT_META } from '../../lib/format';
import { useAsync } from '../../lib/useAsync';
import { Sparkline } from '../../components/Sparkline';
import { Button, Empty, Lozenge, SectionMessage, Skeleton } from '../../components/ui';

type Board = ReadinessBoard & { versions: { id: string; name: string; releaseDate?: string; released: boolean }[] };

export function BoardTab({ projectKey, onOpenGraph, onLoaded }: { projectKey: string; onOpenGraph: (key: string) => void; onLoaded?: (b: Board) => void }) {
  const [fixVersion, setFixVersion] = useState('');
  const state = useAsync(async () => {
    const b = await call<Board>('board.get', { projectKey, fixVersion: fixVersion || undefined });
    onLoaded?.(b);
    return b;
  }, [projectKey, fixVersion]);
  const [scanning, setScanning] = useState<string>();
  const b = state.data;

  const scanAll = async () => {
    if (!b) return;
    const keys = b.unassessed.map((i) => i.key);
    let done = 0;
    try {
      for (let i = 0; i < keys.length; i += 4) {
        const chunk = keys.slice(i, i + 4);
        setScanning(`${done}/${keys.length}`);
        await call('board.scan', { issueKeys: chunk });
        done += chunk.length;
      }
      notify('success', `Scanned ${keys.length} issues`);
    } catch (e) {
      notify('error', 'Batch scan stopped', (e as Error).message);
    } finally {
      setScanning(undefined);
      await state.reload();
    }
  };

  return (
    <div className="stack g16">
      <div className="row wrap between g8">
        <div className="row g8">
          <select className="select" style={{ width: 240 }} aria-label="Release" value={fixVersion} onChange={(e) => setFixVersion(e.target.value)}>
            <option value="">All open work in {projectKey}</option>
            {b?.versions.map((v) => (
              <option key={v.id} value={v.name}>
                {v.name}
                {v.releaseDate ? ` · ${v.releaseDate}` : ''}
              </option>
            ))}
          </select>
          <Button appearance="subtle" onClick={() => void state.reload()} aria-label="Refresh board">
            <RefreshCw size={14} />
          </Button>
        </div>
        {b?.unassessed.length ? (
          <Button appearance="primary" loading={Boolean(scanning)} onClick={scanAll}>
            <Scan size={14} /> {scanning ? `Scanning ${scanning}` : `Scan ${b.unassessed.length} unassessed`}
          </Button>
        ) : null}
      </div>
      {state.error ? <SectionMessage appearance="error">{state.error.message}</SectionMessage> : null}
      {!b && state.loading ? <Skeleton height={240} /> : null}
      {b ? (
        <>
          <div className="grid cols-4">
            <div className="stat">
              <span className="value" style={{ color: 'var(--br-danger-text)' }}>{b.totals.blocked}</span>
              <span className="label">Blocked</span>
            </div>
            <div className="stat">
              <span className="value" style={{ color: 'var(--br-warning-text)' }}>{b.totals.caution}</span>
              <span className="label">Ship with caution</span>
            </div>
            <div className="stat">
              <span className="value" style={{ color: 'var(--br-success-text)' }}>{b.totals.safe}</span>
              <span className="label">Safe to ship</span>
            </div>
            <div className="stat">
              <span className="value">{b.totals.avgScore ?? '—'}</span>
              <span className="label">Average confidence</span>
            </div>
          </div>
          {b.rows.length ? (
            <div className="card flat" style={{ padding: 0, overflowX: 'auto' }}>
              <table className="table">
                <thead>
                  <tr>
                    <th>Issue</th>
                    <th>Score</th>
                    <th>Verdict</th>
                    <th>Blockers</th>
                    <th>Trend</th>
                    <th>Release</th>
                    <th>Assessed</th>
                    <th aria-label="Actions" />
                  </tr>
                </thead>
                <tbody>
                  {b.rows.map((r) => (
                    <tr key={r.issueKey} className="clickable" onClick={() => onOpenGraph(r.issueKey)}>
                      <td>
                        <div className="stack" style={{ gap: 0 }}>
                          <span style={{ fontWeight: 653 }}>{r.issueKey}</span>
                          <span className="subtle truncate" style={{ maxWidth: 360 }}>
                            {r.summary}
                          </span>
                        </div>
                      </td>
                      <td style={{ fontWeight: 653 }}>{r.score}</td>
                      <td>
                        <Lozenge tone={VERDICT_META[r.verdict].tone} bold={r.verdict === 'BLOCKED'}>
                          {VERDICT_META[r.verdict].short}
                        </Lozenge>
                        {r.stale ? <span className="subtlest"> · stale</span> : null}
                      </td>
                      <td>{r.blockers || '—'}</td>
                      <td>
                        <Sparkline values={r.trend} />
                      </td>
                      <td className="subtle">{r.fixVersions.join(', ') || '—'}</td>
                      <td className="subtlest">{relativeTime(r.assessedAt)}</td>
                      <td>
                        <Button appearance="subtle" compact aria-label={`Open blast radius for ${r.issueKey}`} onClick={(e) => { e.stopPropagation(); onOpenGraph(r.issueKey); }}>
                          <Network size={14} />
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <Empty icon={<GaugeIcon size={32} color="var(--br-text-subtlest)" />} title="No assessed work yet">
              Open an issue (the Pre-Flight panel scans it), scan the backlog above, or seed the Judge Demo.
            </Empty>
          )}
          {b.unassessed.length ? (
            <details>
              <summary className="subtle" style={{ cursor: 'pointer' }}>
                {b.unassessed.length} open issues not scanned yet
              </summary>
              <ul className="stack g4" style={{ paddingLeft: 16 }}>
                {b.unassessed.slice(0, 30).map((i) => (
                  <li key={i.key}>
                    <span style={{ fontWeight: 500 }}>{i.key}</span> <span className="subtle">{i.summary}</span>
                  </li>
                ))}
              </ul>
            </details>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
