import { useEffect, useState } from 'react';
import { call, getContext, type ForgeContext } from './lib/bridge';
import { IssuePanel } from './views/IssuePanel';
import { CommandCenter } from './views/CommandCenter';
import { MacroCard } from './views/MacroCard';
import { SectionMessage, Spinner } from './components/ui';

interface Bootstrap {
  isAdmin: boolean;
  demo: { status: string; projectKey?: string; targetKey?: string };
}

/** Routes the single Custom UI bundle by Forge module key. */
export function App() {
  const [ctx, setCtx] = useState<ForgeContext>();
  const [boot, setBoot] = useState<Bootstrap>();
  const [error, setError] = useState<string>();

  useEffect(() => {
    (async () => {
      try {
        const c = await getContext();
        setCtx(c);
        setBoot(await call<Bootstrap>('bootstrap'));
      } catch (e) {
        setError((e as Error).message);
      }
    })();
  }, []);

  if (error) return <div style={{ padding: 8 }}><SectionMessage appearance="error" title="BlastRadius failed to start">{error}</SectionMessage></div>;
  if (!ctx || !boot) return <div className="row" style={{ padding: 16 }}><Spinner /> <span className="subtle">Loading BlastRadius…</span></div>;

  const ext = ctx.extension ?? {};
  switch (ctx.moduleKey) {
    case 'blastradius-preflight-panel':
      return <IssuePanel issueKey={ext.issue?.key ?? ''} isAdmin={boot.isAdmin} />;
    case 'blastradius-command-center': {
      const projectKey = ext.project?.key ?? '';
      const demoTarget = boot.demo.projectKey === projectKey ? boot.demo.targetKey : undefined;
      return <CommandCenter projectKey={projectKey} isAdmin={boot.isAdmin} siteUrl={ctx.siteUrl} demoTarget={boot.demo.status === 'ready' ? demoTarget : undefined} />;
    }
    case 'blastradius-readiness-card':
      return <MacroCard contentId={ext.content?.id} localId={ctx.localId} pageTitle={ext.content?.title} />;
    default:
      return <SectionMessage appearance="warning">Unknown BlastRadius module: {String(ctx.moduleKey)}</SectionMessage>;
  }
}
