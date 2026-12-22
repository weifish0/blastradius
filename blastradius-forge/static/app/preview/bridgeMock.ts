/**
 * DEV ONLY — stands in for @forge/bridge in `vite --mode preview`. Resolver calls are POSTed to the Vite
 * middleware, which runs the real backend handlers against an in-memory Atlassian site.
 */
import { toast } from 'sonner';

const params = new URLSearchParams(window.location.search);
const MODULES: Record<string, string> = { panel: 'blastradius-preflight-panel', center: 'blastradius-command-center', macro: 'blastradius-readiness-card' };

export function previewParams() {
  return {
    module: params.get('module') ?? 'panel',
    issue: params.get('issue') ?? 'PAY-2',
    theme: params.get('theme') ?? 'light',
    admin: params.get('admin') !== 'false',
  };
}

function context() {
  const p = previewParams();
  const projectKey = p.issue.split('-')[0] ?? 'PAY';
  return {
    moduleKey: MODULES[p.module] ?? MODULES.panel,
    issueKey: p.module === 'panel' ? p.issue : undefined,
    projectKey,
    contentId: p.module === 'macro' ? '424242' : undefined,
    localId: p.module === 'macro' ? 'macro-1' : undefined,
    pageTitle: p.module === 'macro' ? `Payments 2.4 release review — ${p.issue}` : undefined,
    admin: p.admin,
  };
}

export async function invoke(fn: string, payload?: unknown): Promise<unknown> {
  const res = await fetch('/__preview/invoke', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ fn, payload, context: context() }) });
  return res.json();
}

export const view = {
  async getContext() {
    const c = context();
    return {
      moduleKey: c.moduleKey,
      accountId: '712020:release-manager',
      siteUrl: 'https://blastradius-demo.atlassian.net',
      localId: c.localId,
      extension: {
        type: c.moduleKey,
        issue: c.issueKey ? { key: c.issueKey } : undefined,
        project: { key: c.projectKey },
        content: c.contentId ? { id: c.contentId, title: c.pageTitle } : undefined,
      },
    };
  },
  async createHistory() {
    // Mirrors Forge's project-page router: the app path lives after the module URL; ?tab= seeds it.
    let pathname = `/${params.get('tab') ?? ''}`;
    const listeners = new Set<(u: { location: { pathname: string } }) => void>();
    return {
      get location() {
        return { pathname };
      },
      push(path: string) {
        pathname = path;
        listeners.forEach((l) => l({ location: { pathname } }));
      },
      listen(l: (u: { location: { pathname: string } }) => void) {
        listeners.add(l);
        return () => listeners.delete(l);
      },
    };
  },
  theme: {
    async enable() {
      document.documentElement.setAttribute('data-color-mode', previewParams().theme === 'dark' ? 'dark' : 'light');
    },
  },
};

export const router = {
  async open(url: string) {
    toast.info('Would open in a new tab', { description: url });
  },
  async navigate(url: string) {
    toast.info('Would navigate', { description: url });
  },
};

export const rovo = {
  async isEnabled() {
    return true;
  },
  async open(payload: { agentName?: string; prompt?: string }) {
    toast('Rovo chat would open', { description: `${payload.agentName ?? 'Rovo'}: “${payload.prompt ?? ''}”` });
  },
};

export function showFlag(opts: { title?: string; description?: string; type?: 'success' | 'info' | 'warning' | 'error' }) {
  const fn = opts.type === 'success' ? toast.success : opts.type === 'error' ? toast.error : opts.type === 'warning' ? toast.warning : toast.info;
  fn(opts.title ?? '', { description: opts.description });
  return { close: async () => true };
}
