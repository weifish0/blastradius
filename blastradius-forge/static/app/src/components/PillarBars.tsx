import { Flame, GitBranch, Landmark, ScrollText, ShieldCheck } from 'lucide-react';
import type { PillarScore } from '../lib/types';
import { scoreTone, toneColor } from '../lib/format';

const ICONS = { incidents: Flame, adr: Landmark, dependencies: GitBranch, postmortems: ScrollText, governance: ShieldCheck } as const;

export function PillarBars({ pillars, onSelect }: { pillars: PillarScore[]; onSelect?: (id: PillarScore['id']) => void }) {
  return (
    <div className="stack g12" role="list" aria-label="Confidence pillars">
      {pillars.map((p) => {
        const Icon = ICONS[p.id];
        const tone = scoreTone(p.score);
        return (
          <div key={p.id} role="listitem" className="stack g4" style={{ cursor: onSelect ? 'pointer' : undefined }} onClick={() => onSelect?.(p.id)}>
            <div className="row between g8">
              <span className="row g4 grow" style={{ minWidth: 0 }}>
                <Icon size={14} aria-hidden color="var(--br-text-subtle)" style={{ flex: 'none' }} />
                <span className="truncate" style={{ fontWeight: 500 }} title={p.label}>
                  {p.label}
                </span>
                <span className="subtlest" style={{ flex: 'none' }}>
                  · {Math.round(p.weight * 100)}%
                </span>
              </span>
              <span style={{ fontWeight: 653, color: tone === 'danger' ? 'var(--br-danger-text)' : undefined }}>{p.score}</span>
            </div>
            <div className="pillar-bar" aria-hidden>
              <span style={{ width: `${p.score}%`, background: toneColor(tone) }} />
            </div>
            <span className="subtlest truncate" title={p.summary}>
              {p.summary}
            </span>
          </div>
        );
      })}
    </div>
  );
}
