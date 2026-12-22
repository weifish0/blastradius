import { useMemo, useState } from 'react';
import { Bot, Play, PlugZap, ShieldCheck, Terminal } from 'lucide-react';
import type { McpAuditEntry, ToolResponse } from '../../lib/types';
import { call, notify } from '../../lib/bridge';
import { relativeTime } from '../../lib/format';
import { useAsync } from '../../lib/useAsync';
import { Button, CodeBlock, Empty, Lozenge, SectionMessage, Skeleton, Tabs } from '../../components/ui';

interface ToolInfo {
  name: string;
  title: string;
  verb: string;
  description: string;
  inputs: { name: string; title: string; description: string; type: string; required: boolean }[];
}
interface Overview {
  audit: McpAuditEntry[];
  stats: { total: number; allowed: number; warned: number; blocked: number; p50: number | null; agents: { name: string; calls: number }[] };
  setup: { url: string; claudeCode: string; cursor: string; vscode: string; adminNote: string; tools: ToolInfo[] };
}

type Client = 'claude' | 'cursor' | 'vscode';

export function McpTab({ defaultIssueKey, projectKey }: { defaultIssueKey?: string; projectKey: string }) {
  const state = useAsync(() => call<Overview>('mcp.overview', { limit: 100 }), []);
  const [client, setClient] = useState<Client>('claude');
  const o = state.data;
  if (!o) return state.error ? <SectionMessage appearance="error">{state.error.message}</SectionMessage> : <Skeleton height={320} />;

  return (
    <div className="stack g24">
      <div className="grid cols-4">
        <div className="stat">
          <span className="value">{o.stats.total}</span>
          <span className="label">Agent tool calls</span>
        </div>
        <div className="stat">
          <span className="value" style={{ color: 'var(--br-danger-text)' }}>{o.stats.blocked}</span>
          <span className="label">Blocked before code was written</span>
        </div>
        <div className="stat">
          <span className="value" style={{ color: 'var(--br-warning-text)' }}>{o.stats.warned}</span>
          <span className="label">Warned</span>
        </div>
        <div className="stat">
          <span className="value">{o.stats.p50 !== null ? `${o.stats.p50} ms` : '—'}</span>
          <span className="label">Median latency</span>
        </div>
      </div>

      <section className="grid cols-2" aria-label="Connect agents">
        <div className="card flat stack g12">
          <h3 className="row g8">
            <PlugZap size={18} /> Connect a coding agent
          </h3>
          <p className="subtle">
            BlastRadius ships a Rovo MCP server. Agents authenticate as the signed-in Atlassian user, so they only see what that user can see.
          </p>
          <Tabs<Client>
            label="MCP client"
            value={client}
            onChange={setClient}
            tabs={[
              { id: 'claude', label: 'Claude Code' },
              { id: 'cursor', label: 'Cursor' },
              { id: 'vscode', label: 'VS Code' },
            ]}
          />
          <CodeBlock label={`${client} configuration`} code={client === 'claude' ? o.setup.claudeCode : client === 'cursor' ? o.setup.cursor : o.setup.vscode} />
          <SectionMessage appearance="warning" title="One-time admin step">
            {o.setup.adminNote}
          </SectionMessage>
          <div className="stack g4">
            <span className="label">Recommended agent instruction (AGENTS.md / CLAUDE.md)</span>
            <CodeBlock label="agent instruction" code={'Before implementing any Jira issue, call the BlastRadius tool check_ship_confidence with the issue key and your planned approach. If the decision is BLOCKED, stop and report the blockers; never work around them. Use request_risk_waiver only with a human-readable justification — a human must approve it.'} />
          </div>
        </div>
        <ToolConsole tools={o.setup.tools} defaultIssueKey={defaultIssueKey} projectKey={projectKey} onRan={() => void state.reload()} />
      </section>

      <section className="stack g12" aria-labelledby="audit-h">
        <div className="row between">
          <h3 id="audit-h" className="row g8">
            <ShieldCheck size={18} /> Agent audit trail
          </h3>
          <span className="row g8 wrap">
            {o.stats.agents.map((a) => (
              <Lozenge key={a.name} tone="discovery">
                <Bot size={10} aria-hidden /> {a.name} · {a.calls}
              </Lozenge>
            ))}
          </span>
        </div>
        {o.audit.length ? (
          <div className="card flat" style={{ padding: 0, overflowX: 'auto' }}>
            <table className="table">
              <thead>
                <tr>
                  <th>When</th>
                  <th>Agent</th>
                  <th>Tool</th>
                  <th>Target</th>
                  <th>Decision</th>
                  <th>Summary</th>
                  <th>Latency</th>
                </tr>
              </thead>
              <tbody>
                {o.audit.map((a) => (
                  <tr key={a.id}>
                    <td className="subtlest">{relativeTime(a.createdAt)}</td>
                    <td style={{ fontWeight: 500 }}>
                      {a.agentName}
                      {a.isDemo ? <span className="subtlest"> · demo seed</span> : null}
                    </td>
                    <td>
                      <code>{a.tool}</code>
                    </td>
                    <td>{a.issueKey ?? a.scope ?? '—'}</td>
                    <td>
                      <Lozenge tone={a.decision === 'BLOCKED' ? 'danger' : a.decision === 'WARNED' ? 'warning' : 'success'} bold={a.decision === 'BLOCKED'}>
                        {a.decision}
                      </Lozenge>
                    </td>
                    <td className="subtle" style={{ maxWidth: 420 }}>
                      {a.summary}
                    </td>
                    <td className="subtlest">{a.latencyMs} ms</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty icon={<Bot size={24} />} title="No agent calls yet">
            Connect an agent above, or try a tool from the console.
          </Empty>
        )}
      </section>
    </div>
  );
}

function ToolConsole({ tools, defaultIssueKey, projectKey, onRan }: { tools: ToolInfo[]; defaultIssueKey?: string; projectKey: string; onRan: () => void }) {
  const [toolName, setToolName] = useState(tools[0]?.name ?? '');
  const tool = useMemo(() => tools.find((t) => t.name === toolName), [tools, toolName]);
  const [values, setValues] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ToolResponse>();

  const valueFor = (name: string) => values[name] ?? (name === 'issueKey' ? defaultIssueKey ?? '' : name === 'projectKey' ? projectKey : name === 'scope' ? 'payments-ledger settlement' : '');

  const run = async () => {
    if (!tool) return;
    setBusy(true);
    setResult(undefined);
    try {
      const input: Record<string, unknown> = {};
      for (const i of tool.inputs) {
        if (i.name === 'agentName') continue;
        const v = valueFor(i.name).trim();
        if (v) input[i.name] = i.type === 'integer' || i.type === 'number' ? Number(v) : v;
      }
      const r = await call<ToolResponse>('mcp.tryTool', { tool: tool.name, input });
      setResult(r);
      onRan();
    } catch (e) {
      notify('error', 'Tool call failed', (e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="card flat stack g12">
      <h3 className="row g8">
        <Terminal size={18} /> Try the MCP tools
      </h3>
      <p className="subtle">Runs the exact tool code path an external agent hits, audited as <code>console-simulator</code>.</p>
      <div className="field">
        <label htmlFor="tool-pick">Tool</label>
        <select id="tool-pick" className="select" value={toolName} onChange={(e) => { setToolName(e.target.value); setResult(undefined); }}>
          {tools.map((t) => (
            <option key={t.name} value={t.name}>
              {t.name} ({t.verb})
            </option>
          ))}
        </select>
        <span className="helper">{tool?.description}</span>
      </div>
      {tool?.inputs
        .filter((i) => i.name !== 'agentName')
        .map((i) => (
          <div key={i.name} className="field">
            <label htmlFor={`in-${i.name}`}>
              {i.title}
              {i.required ? ' *' : ''}
            </label>
            {i.name === 'justification' || i.name === 'plannedChange' ? (
              <textarea id={`in-${i.name}`} className="textarea" value={valueFor(i.name)} onChange={(e) => setValues((v) => ({ ...v, [i.name]: e.target.value }))} placeholder={i.description} />
            ) : (
              <input id={`in-${i.name}`} className="input" inputMode={i.type === 'integer' ? 'numeric' : undefined} value={valueFor(i.name)} onChange={(e) => setValues((v) => ({ ...v, [i.name]: e.target.value }))} placeholder={i.description} />
            )}
          </div>
        ))}
      <Button appearance="primary" loading={busy} onClick={run} style={{ alignSelf: 'flex-start' }}>
        <Play size={14} /> Run {toolName}
      </Button>
      {result ? (
        <div className="stack g8">
          <div className="row g8">
            {result.decision ? (
              <Lozenge tone={result.decision === 'BLOCKED' ? 'danger' : result.decision === 'WARNED' ? 'warning' : 'success'} bold>
                {result.decision}
              </Lozenge>
            ) : null}
            {result.error ? <Lozenge tone="danger">{result.error.code}</Lozenge> : null}
            <span className="subtlest">{result.latencyMs} ms · audit {result.auditId}</span>
          </div>
          <p>{result.summary}</p>
          <CodeBlock label="tool response" code={JSON.stringify(result.data ?? result.error, null, 2).slice(0, 6000)} />
        </div>
      ) : null}
    </div>
  );
}
