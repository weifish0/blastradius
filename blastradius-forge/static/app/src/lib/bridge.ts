/**
 * Thin, typed wrapper over @forge/bridge. Every resolver returns `{ ok, data } | { ok: false, error }`.
 * In `--mode preview` the bridge module is aliased to preview/bridgeMock.ts (dev only).
 */
import { invoke, router, rovo, showFlag, view } from '@forge/bridge';

export class ResolverError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

type Envelope<T> = { ok: true; data: T } | { ok: false; error: { code: string; message: string } };

export async function call<T>(fn: string, payload: Record<string, unknown> = {}): Promise<T> {
  const res = (await invoke(fn, payload)) as Envelope<T> | undefined;
  if (!res) throw new ResolverError('EMPTY', 'No response from BlastRadius. Please retry.');
  if (!res.ok) throw new ResolverError(res.error.code, res.error.message);
  return res.data;
}

export interface ForgeContext {
  moduleKey?: string;
  accountId?: string;
  siteUrl?: string;
  extension?: {
    type?: string;
    issue?: { key?: string; id?: string };
    project?: { key?: string; id?: string };
    content?: { id?: string; title?: string };
    config?: { issueKey?: string };
  };
  localId?: string;
}

export async function getContext(): Promise<ForgeContext> {
  return (await view.getContext()) as unknown as ForgeContext;
}

export async function enableTheme(): Promise<void> {
  try {
    await view.theme.enable();
  } catch {
    /* older hosts: fall back to light tokens */
  }
}

export type FlagType = 'success' | 'info' | 'warning' | 'error';

/** Native Atlassian flag (falls back to an in-frame toast when the host does not support flags). */
export function notify(type: FlagType, title: string, description?: string): void {
  try {
    showFlag({ id: `br-${Date.now()}`, title, description, type, isAutoDismiss: type !== 'error' });
  } catch {
    fallbackToast(type, title, description);
  }
}

let toastImpl: ((type: FlagType, title: string, description?: string) => void) | undefined;
export function registerToast(fn: typeof toastImpl): void {
  toastImpl = fn;
}
function fallbackToast(type: FlagType, title: string, description?: string) {
  toastImpl?.(type, title, description);
}

export async function openUrl(url: string): Promise<void> {
  try {
    await router.open(url);
  } catch {
    window.open(url, '_blank', 'noopener');
  }
}

export const RELEASE_OFFICER = { agentKey: 'blastradius-release-officer', agentName: 'BlastRadius Release Officer' } as const;

export async function askReleaseOfficer(prompt: string): Promise<boolean> {
  try {
    if (!(await rovo.isEnabled())) return false;
    await rovo.open({ type: 'forge', ...RELEASE_OFFICER, prompt });
    return true;
  } catch {
    return false;
  }
}

/** Minimal slice of the `history` API returned by `view.createHistory()` on Jira project pages. */
export interface AppHistory {
  location: { pathname: string };
  push(path: string): void;
  listen(listener: (update: { location: { pathname: string } } | { pathname: string }) => void): () => void;
}

/** Deep-linkable routes inside full-page modules. Resolves to undefined where the host has no router. */
export async function appHistory(): Promise<AppHistory | undefined> {
  try {
    return (await view.createHistory()) as unknown as AppHistory;
  } catch {
    return undefined;
  }
}
