import { CheckCircle2, CircleDashed, AlertTriangle, XCircle } from 'lucide-react';
import type { SourceStatus } from '../lib/types';

const ICON = { ok: CheckCircle2, degraded: AlertTriangle, unavailable: XCircle, skipped: CircleDashed } as const;
const COLOR = { ok: 'var(--br-success-text)', degraded: 'var(--br-warning-text)', unavailable: 'var(--br-danger-text)', skipped: 'var(--br-text-subtlest)' } as const;

/** Transparent per-source status: judges and users see exactly which context was (not) available. */
export function SourcesBar({ sources }: { sources: SourceStatus[] }) {
  return (
    <ul className="stack g4" style={{ listStyle: 'none', margin: 0, padding: 0 }} aria-label="Context sources">
      {sources.map((s) => {
        const Icon = ICON[s.state];
        return (
          <li key={s.source} className="row top g8" title={`${s.state} · ${s.latencyMs} ms`}>
            <Icon size={14} color={COLOR[s.state]} aria-label={s.state} style={{ marginTop: 3, flex: 'none' }} />
            <span className="grow">
              <span style={{ fontWeight: 500 }}>{s.source}</span> <span className="subtlest">— {s.detail}</span>
            </span>
            <span className="subtlest">{s.latencyMs} ms</span>
          </li>
        );
      })}
    </ul>
  );
}
