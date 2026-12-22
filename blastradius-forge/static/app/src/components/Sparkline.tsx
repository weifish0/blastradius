/** Tiny trend line for score history (0–100). */
export function Sparkline({ values, width = 96, height = 24, label = 'Score trend' }: { values: number[]; width?: number; height?: number; label?: string }) {
  if (values.length < 2) return <span className="subtlest">—</span>;
  const max = 100;
  const step = width / (values.length - 1);
  const pts = values.map((v, i) => [i * step, height - (v / max) * (height - 4) - 2] as const);
  const d = pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
  const last = values.at(-1)!;
  const first = values[0]!;
  const color = last > first ? 'var(--br-success-bold)' : last < first ? 'var(--br-danger-bold)' : 'var(--br-border-bold)';
  return (
    <svg width={width} height={height} role="img" aria-label={`${label}: from ${first} to ${last}`}>
      <path d={d} fill="none" stroke={color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
      <circle cx={pts.at(-1)![0]} cy={pts.at(-1)![1]} r={2.5} fill={color} />
    </svg>
  );
}
