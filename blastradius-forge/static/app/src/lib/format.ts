import type { Product, Severity, Verdict } from './types';

export const VERDICT_META: Record<Verdict, { label: string; tone: 'danger' | 'warning' | 'success'; decision: string; short: string }> = {
  BLOCKED: { label: 'Blocked', tone: 'danger', decision: 'NO-GO', short: 'Blocked' },
  SHIP_WITH_CAUTION: { label: 'Ship with caution', tone: 'warning', decision: 'GO WITH CONDITIONS', short: 'Caution' },
  SAFE_TO_SHIP: { label: 'Safe to ship', tone: 'success', decision: 'GO', short: 'Safe' },
};

export const SEVERITY_META: Record<Severity, { label: string; tone: 'danger' | 'warning' | 'neutral' | 'success' | 'info'; color: string }> = {
  critical: { label: 'Critical', tone: 'danger', color: 'var(--br-danger-bold)' },
  high: { label: 'High', tone: 'warning', color: 'var(--br-chart-3)' },
  medium: { label: 'Medium', tone: 'warning', color: 'var(--br-warning-bold)' },
  low: { label: 'Low', tone: 'neutral', color: 'var(--br-border-bold)' },
  info: { label: 'Info', tone: 'success', color: 'var(--br-success-bold)' },
};

export const PRODUCT_META: Record<Product, { label: string; color: string }> = {
  jira: { label: 'Jira', color: 'var(--br-brand)' },
  confluence: { label: 'Confluence', color: 'var(--br-chart-1)' },
  jsm: { label: 'Service Management', color: 'var(--br-chart-4)' },
  goals: { label: 'Goals', color: 'var(--br-success-bold)' },
  'teamwork-graph': { label: 'Teamwork Graph', color: 'var(--br-chart-2)' },
  mcp: { label: 'AI agents (MCP)', color: 'var(--br-chart-3)' },
  blastradius: { label: 'BlastRadius', color: 'var(--br-border-bold)' },
};

export function scoreTone(score: number): 'danger' | 'warning' | 'success' {
  return score < 50 ? 'danger' : score < 80 ? 'warning' : 'success';
}

export function toneColor(tone: 'danger' | 'warning' | 'success'): string {
  return tone === 'danger' ? 'var(--br-danger-bold)' : tone === 'warning' ? 'var(--br-warning-bold)' : 'var(--br-success-bold)';
}

const rtf = typeof Intl !== 'undefined' && 'RelativeTimeFormat' in Intl ? new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' }) : undefined;

export function relativeTime(ms: number | undefined, now = Date.now()): string {
  if (!ms) return 'never';
  const diff = ms - now;
  const abs = Math.abs(diff);
  const units: [Intl.RelativeTimeFormatUnit, number][] = [
    ['day', 86_400_000],
    ['hour', 3_600_000],
    ['minute', 60_000],
  ];
  for (const [unit, size] of units) if (abs >= size) return rtf ? rtf.format(Math.round(diff / size), unit) : `${Math.round(abs / size)} ${unit}s`;
  return 'just now';
}

export function dateTime(ms: number | undefined): string {
  if (!ms) return '—';
  return new Date(ms).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export function shortHash(h: string | undefined, n = 10): string {
  return h ? `${h.slice(0, n)}…` : '—';
}

export function plural(n: number, word: string, pluralWord = `${word}s`): string {
  return `${n} ${n === 1 ? word : pluralWord}`;
}
