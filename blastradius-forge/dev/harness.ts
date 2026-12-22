/**
 * DEV / TEST ONLY — composition root for running the real BlastRadius services against the in-memory
 * fake Atlassian site and the in-memory store (tests, local preview, MCP simulator).
 */
import { MemoryStore } from '../src/persistence/memoryStore';
import type { Actor } from '../src/domain/types';
import type { Deps, TwgPublisher } from '../src/services/deps';
import { DEMO_STEPS, runDemoStep, type DemoState } from '../src/services/demoSeeder';
import { FakeAtlassianSite, enrichDemoGraph, type FakeSiteOptions } from './fakeSite';

export interface Harness {
  site: FakeAtlassianSite;
  store: MemoryStore;
  deps: Deps;
  human: Actor;
  agent: (name: string) => Actor;
  logs: { message: string; data?: Record<string, unknown> }[];
  published: string[];
  clock: { now: number; advance(ms: number): void };
}

export interface HarnessOptions extends FakeSiteOptions {
  /** Fixed start time (ms). Defaults to 2026-12-18T09:00:00Z for deterministic runs. */
  start?: number;
  /** Attach a user-context Teamwork Graph client (default true). */
  graph?: boolean;
  /** Attach a recording Teamwork Graph publisher (default true). */
  twg?: boolean;
}

export const DEFAULT_START = Date.UTC(2026, 11, 18, 9, 0, 0);

export function createHarness(options: HarnessOptions = {}): Harness {
  const clock = {
    now: options.start ?? DEFAULT_START,
    advance(ms: number) {
      this.now += ms;
    },
  };
  const site = new FakeAtlassianSite({ ...options, clock: () => clock.now });
  const store = new MemoryStore();
  const logs: Harness['logs'] = [];
  const published: string[] = [];
  let seq = 0;
  const twg: TwgPublisher = {
    async publish(a) {
      published.push(a.issueKey);
      return { state: 'published', detail: `Assessment for ${a.issueKey} written to Teamwork Graph as atlassian:document (local recorder).` };
    },
  };
  const deps: Deps = {
    jira: site.jira,
    confluence: site.confluence,
    graph: options.graph === false ? undefined : site.graph,
    store,
    now: () => clock.now,
    newId: (prefix) => `${prefix}_${(++seq).toString(36).padStart(4, '0')}`,
    cloudId: site.cloudId,
    twg: options.twg === false ? undefined : twg,
    log: (message, data) => logs.push({ message, data }),
  };
  const human: Actor = { accountId: site.me.accountId, displayName: site.me.displayName, channel: 'ui' };
  const agent = (name: string): Actor => ({ accountId: site.me.accountId, displayName: site.me.displayName, channel: 'agent', agentName: name });
  return { site, store, deps, human, agent, logs, published, clock };
}

/** Run every Judge Demo step (exactly what the Command Center does, step by step) and wire TWG fixtures. */
export async function seedDemo(h: Harness): Promise<DemoState> {
  let state: DemoState | undefined;
  for (const step of DEMO_STEPS) {
    if (step === 'assess' && state) {
      const adrIds = [state.pages.adr014?.id, state.pages.adr009?.id].filter((x): x is string => Boolean(x));
      enrichDemoGraph(h.site, { target: state.issues.target?.key }, adrIds);
    }
    state = await runDemoStep(h.deps, h.human, h.site.project.key, step);
  }
  return state!;
}
