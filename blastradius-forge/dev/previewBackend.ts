/**
 * DEV ONLY — backend for the local Custom UI preview (`npm run preview`). Loaded by the Vite dev server
 * (static/app/vite.config.ts) via ssrLoadModule. Runs the REAL resolver handlers against the in-memory
 * fake Atlassian site and MemoryStore. Never bundled into the Forge app.
 */
import { GuardrailError } from '../src/domain/waiver';
import { describeError, HttpError } from '../src/platform/http';
import { uiHandlers, type UiContext } from '../src/services/uiApi';
import { createHarness, seedDemo, type Harness } from './harness';
import { enrichDemoGraph } from './fakeSite';

let harness: Harness | undefined;
let booting: Promise<Harness> | undefined;

async function boot(fresh: boolean): Promise<Harness> {
  const h = createHarness({ start: Date.now() });
  // Keep the preview clock real so relative times ("2 minutes ago") behave like production.
  h.deps.now = () => Date.now();
  if (!fresh) await seedDemo(h);
  return h;
}

async function get(fresh = false): Promise<Harness> {
  if (harness) return harness;
  booting ??= boot(fresh).then((h) => (harness = h));
  return booting;
}

export interface PreviewContext {
  moduleKey?: string;
  issueKey?: string;
  projectKey?: string;
  contentId?: string;
  localId?: string;
  pageTitle?: string;
  admin?: boolean;
}

export async function invoke(fn: string, payload: Record<string, unknown> = {}, context: PreviewContext = {}): Promise<unknown> {
  if (fn === '__preview.reset') {
    harness = undefined;
    booting = undefined;
    await get(Boolean(payload.fresh));
    return { ok: true, data: { reset: true } };
  }
  const h = await get();
  if (fn === '__preview.info') {
    return {
      ok: true,
      data: {
        siteUrl: h.site.baseUrl,
        projectKey: h.site.project.key,
        issues: [...h.site.issues.values()].map((i) => ({ key: i.key, summary: i.summary })),
      },
    };
  }
  const handler = uiHandlers[fn];
  if (!handler) return { ok: false, error: { code: 'NOT_FOUND', message: `No resolver function ${fn}` } };
  h.site.admin = context.admin !== false;
  const ctx: UiContext = {
    actor: h.human,
    appId: '00000000-0000-4000-8000-00000000b1a5',
    environmentType: 'PREVIEW',
    moduleKey: context.moduleKey,
    issueKey: context.issueKey,
    projectKey: context.projectKey ?? context.issueKey?.split('-')[0] ?? h.site.project.key,
    contentId: context.contentId,
    localId: context.localId,
  };
  try {
    // The fake site's Teamwork Graph fixtures stand in for the real graph after the UI seeds the demo.
    if (fn === 'demo.step' && payload.step === 'assess') {
      const s = (await h.store.getSetting<{ issues?: { target?: { key: string } }; pages?: Record<string, { id: string }> }>('demo.state')) ?? {};
      enrichDemoGraph(h.site, { target: s.issues?.target?.key }, [s.pages?.adr014?.id, s.pages?.adr009?.id].filter((x): x is string => Boolean(x)));
    }
    const data = await handler(h.deps, ctx, payload);
    return { ok: true, data: JSON.parse(JSON.stringify(data ?? null)) };
  } catch (err) {
    const code = err instanceof GuardrailError ? err.code : err instanceof HttpError ? `HTTP_${err.status}` : 'INTERNAL';
    return { ok: false, error: { code, message: err instanceof GuardrailError ? err.message : describeError(err) } };
  }
}
