/** Jira project page: "BlastRadius Command Center". */
import { useEffect, useRef, useState } from 'react';
import { BookOpen, Bot, FlaskConical, LayoutList, Network } from 'lucide-react';
import { Tabs } from '../components/ui';
import { GraphTab } from './command/GraphTab';
import { BoardTab } from './command/BoardTab';
import { AdrTab } from './command/AdrTab';
import { McpTab } from './command/McpTab';
import { DemoTab } from './command/DemoTab';
import { appHistory, type AppHistory } from '../lib/bridge';

type Tab = 'graph' | 'board' | 'adrs' | 'mcp' | 'demo';
const TABS: readonly Tab[] = ['board', 'graph', 'adrs', 'mcp', 'demo'];

/** `/mcp` → 'mcp'; anything unknown → undefined (keeps the default tab). */
function tabFromPath(pathname: string): Tab | undefined {
  const seg = pathname.split('/').filter(Boolean)[0];
  return TABS.find((t) => t === seg);
}

export function CommandCenter({ projectKey, isAdmin, siteUrl, demoTarget }: { projectKey: string; isAdmin: boolean; siteUrl?: string; demoTarget?: string }) {
  const [tab, setTabState] = useState<Tab>(demoTarget ? 'graph' : 'board');
  const history = useRef<AppHistory | undefined>(undefined);

  // Deep links: each tab is a route on the Jira project page (shareable URL, browser back/forward work).
  useEffect(() => {
    let unlisten: (() => void) | undefined;
    let cancelled = false;
    void appHistory().then((h) => {
      if (!h || cancelled) return;
      history.current = h;
      const initial = tabFromPath(h.location.pathname);
      if (initial) setTabState(initial);
      unlisten = h.listen((update) => {
        const loc = 'location' in update ? update.location : update;
        const next = tabFromPath(loc.pathname);
        if (next) setTabState(next);
      });
    });
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, []);

  const setTab = (next: Tab) => {
    setTabState(next);
    const h = history.current;
    if (h && tabFromPath(h.location.pathname) !== next) h.push(`/${next}`);
  };
  const [graphKey, setGraphKey] = useState<string | undefined>(demoTarget);
  const [candidates, setCandidates] = useState<{ key: string; summary: string; score?: number }[]>([]);

  const openGraph = (key?: string) => {
    if (key) setGraphKey(key);
    setTab('graph');
  };

  return (
    <div className="page stack g8">
      <header className="row between wrap g8" style={{ marginBottom: 8 }}>
        <div className="row g12">
          <img src="./blastradius-icon.svg" width={32} height={32} alt="" />
          <div className="stack" style={{ gap: 0 }}>
            <h2>BlastRadius Command Center</h2>
            <span className="subtle">Context-aware change confidence for {projectKey} — for humans and AI coding agents.</span>
          </div>
        </div>
      </header>
      <Tabs<Tab>
        label="Command Center sections"
        value={tab}
        onChange={setTab}
        tabs={[
          { id: 'board', label: 'Release readiness', icon: <LayoutList size={16} /> },
          { id: 'graph', label: 'Blast radius graph', icon: <Network size={16} /> },
          { id: 'adrs', label: 'Living ADRs & freezes', icon: <BookOpen size={16} /> },
          { id: 'mcp', label: 'AI agents (MCP)', icon: <Bot size={16} /> },
          { id: 'demo', label: 'Judge demo', icon: <FlaskConical size={16} /> },
        ]}
      />
      <div role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`}>
        {tab === 'board' ? (
          <BoardTab
            projectKey={projectKey}
            onOpenGraph={openGraph}
            onLoaded={(b) => setCandidates(b.rows.map((r) => ({ key: r.issueKey, summary: r.summary, score: r.score })))}
          />
        ) : null}
        {tab === 'graph' ? <GraphTab issueKey={graphKey} candidates={candidates} onPick={(k) => setGraphKey(k)} /> : null}
        {tab === 'adrs' ? <AdrTab projectKey={projectKey} isAdmin={isAdmin} /> : null}
        {tab === 'mcp' ? <McpTab projectKey={projectKey} defaultIssueKey={graphKey} /> : null}
        {tab === 'demo' ? <DemoTab projectKey={projectKey} isAdmin={isAdmin} siteUrl={siteUrl} onReady={(k) => openGraph(k)} /> : null}
      </div>
    </div>
  );
}
