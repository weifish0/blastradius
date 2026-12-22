import type { Verdict } from '../lib/types';
import { scoreTone, toneColor, VERDICT_META } from '../lib/format';

/** Radial confidence gauge (270° arc). */
export function Gauge({ score, verdict, size = 132, label = 'Ship confidence' }: { score: number; verdict: Verdict; size?: number; label?: string }) {
  const stroke = Math.max(8, Math.round(size / 11));
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const arc = 0.75 * c;
  const pct = Math.max(0, Math.min(100, score)) / 100;
  const color = toneColor(VERDICT_META[verdict].tone === 'success' ? scoreTone(score) : VERDICT_META[verdict].tone);
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={`${label}: ${score} out of 100, ${VERDICT_META[verdict].label}`}>
      <g transform={`rotate(135 ${size / 2} ${size / 2})`}>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--br-neutral-hovered)" strokeWidth={stroke} strokeDasharray={`${arc} ${c}`} strokeLinecap="round" />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke={color}
          strokeWidth={stroke}
          strokeDasharray={`${arc * pct} ${c}`}
          strokeLinecap="round"
          style={{ transition: 'stroke-dasharray 600ms cubic-bezier(.2,.8,.2,1)' }}
        />
      </g>
      <text x="50%" y="48%" textAnchor="middle" dominantBaseline="middle" fontSize={size * 0.3} fontWeight={653} fill="var(--br-text)">
        {score}
      </text>
      <text x="50%" y="70%" textAnchor="middle" fontSize={Math.max(10, size * 0.085)} fill="var(--br-text-subtlest)">
        / 100
      </text>
    </svg>
  );
}
