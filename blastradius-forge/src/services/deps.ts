import { getSiteUrl } from '../adapters/jira';
import type { Assessment } from '../domain/types';
import type { Store } from '../persistence/store';
import type { GraphHttp, ProductHttp } from '../platform/http';

export interface TwgPublishResult {
  state: 'published' | 'not-configured' | 'rejected' | 'error';
  detail: string;
}

/** Writes BlastRadius insights into Teamwork Graph (graph:connector). Optional — absent in tests/preview by default. */
export interface TwgPublisher {
  publish(a: Assessment): Promise<TwgPublishResult>;
}

export interface Deps {
  jira: ProductHttp;
  confluence: ProductHttp;
  /** Present only when running with a user session (resolvers, actions). */
  graph?: GraphHttp;
  store: Store;
  now: () => number;
  newId: (prefix: string) => string;
  cloudId?: string;
  siteUrl?: string;
  twg?: TwgPublisher;
  log: (message: string, data?: Record<string, unknown>) => void;
}

export const SETTINGS = {
  siteUrl: 'site.url',
  builtinRules: 'adr.builtinRules.v1',
  briefSpace: 'brief.spaceKey',
  twgConnection: 'twg.connection',
  twgLastPublish: 'twg.lastPublish',
  demoState: 'demo.state',
  jsmProbe: 'jsm.probe',
  macroBinding: (contentId: string, localId: string) => `macro.${contentId}.${localId}`.slice(0, 120),
} as const;

export async function resolveSiteUrl(deps: Deps): Promise<string> {
  if (deps.siteUrl) return deps.siteUrl;
  const cached = await deps.store.getSetting<string>(SETTINGS.siteUrl);
  if (cached) return cached;
  const url = await getSiteUrl(deps.jira);
  if (url) await deps.store.setSetting(SETTINGS.siteUrl, url);
  return url;
}
