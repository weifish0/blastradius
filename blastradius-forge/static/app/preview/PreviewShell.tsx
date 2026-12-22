/** DEV ONLY — local preview chrome: module switcher, issue picker, theme and permission toggles. */
import { useEffect, useState, type ReactNode } from 'react';
import { previewParams } from './bridgeMock';

interface Info {
  siteUrl: string;
  projectKey: string;
  issues: { key: string; summary: string }[];
}

function go(next: Partial<ReturnType<typeof previewParams>>) {
  const p = { ...previewParams(), ...next };
  const q = new URLSearchParams({ module: p.module, issue: p.issue, theme: p.theme, admin: String(p.admin) });
  window.location.search = q.toString();
}

export function PreviewShell({ children }: { children: ReactNode }) {
  const p = previewParams();
  const [info, setInfo] = useState<Info>();
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    void fetch('/__preview/invoke', { method: 'POST', body: JSON.stringify({ fn: '__preview.info' }) })
      .then((r) => r.json())
      .then((r) => setInfo(r.data));
  }, []);
  const reset = async (fresh: boolean) => {
    setBusy(true);
    await fetch('/__preview/invoke', { method: 'POST', body: JSON.stringify({ fn: '__preview.reset', payload: { fresh } }) });
    window.location.reload();
  };
  const width = p.module === 'panel' ? 760 : p.module === 'macro' ? 820 : undefined;
  return (
    <div style={{ minHeight: '100vh', background: 'var(--br-surface-sunken)' }}>
      <div role="banner" aria-label="Local preview controls" style={{ position: 'sticky', top: 0, zIndex: 40, display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', padding: '8px 16px', background: 'var(--br-discovery-bg)', borderBottom: '1px solid var(--br-border)', fontSize: 12 }}>
        <strong style={{ color: 'var(--br-discovery-text)' }}>LOCAL PREVIEW</strong>
        <span className="subtle">real resolvers · in-memory Atlassian site · not part of the Forge build</span>
        <span style={{ flex: 1 }} />
        <select className="select" style={{ width: 190, minHeight: 28 }} aria-label="Module" value={p.module} onChange={(e) => go({ module: e.target.value })}>
          <option value="panel">Jira issue panel</option>
          <option value="center">Jira project page</option>
          <option value="macro">Confluence macro</option>
        </select>
        <select className="select" style={{ width: 300, minHeight: 28 }} aria-label="Issue" value={p.issue} onChange={(e) => go({ issue: e.target.value })}>
          {(info?.issues ?? [{ key: p.issue, summary: '' }]).map((i) => (
            <option key={i.key} value={i.key}>
              {i.key} {i.summary.slice(0, 40)}
            </option>
          ))}
        </select>
        <button type="button" className="btn compact" onClick={() => go({ theme: p.theme === 'dark' ? 'light' : 'dark' })}>
          {p.theme === 'dark' ? 'Light' : 'Dark'} theme
        </button>
        <button type="button" className="btn compact" onClick={() => go({ admin: !p.admin })}>
          {p.admin ? 'Admin' : 'Non-admin'} user
        </button>
        <button type="button" className="btn compact" disabled={busy} onClick={() => void reset(false)}>
          Reset + seed
        </button>
        <button type="button" className="btn compact" disabled={busy} onClick={() => void reset(true)}>
          Empty site
        </button>
      </div>
      <div style={{ maxWidth: width, margin: width ? '16px auto' : 0, background: 'var(--br-surface)', borderRadius: width ? 8 : 0, boxShadow: width ? 'var(--br-shadow-raised)' : undefined, padding: width ? 16 : 0 }}>{children}</div>
    </div>
  );
}
