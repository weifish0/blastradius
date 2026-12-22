import { useState } from 'react';
import { CheckCircle2, Circle, ExternalLink, FlaskConical, Play, Trash2 } from 'lucide-react';
import type { CleanupReport, DemoArtifact, DemoState } from '../../lib/types';
import { call, notify, openUrl } from '../../lib/bridge';
import { useAsync } from '../../lib/useAsync';
import { Button, Lozenge, Modal, SectionMessage, Skeleton, Spinner } from '../../components/ui';

const ARTIFACT_PRODUCT: Record<string, string> = { jira: 'Jira', confluence: 'Confluence', 'jira-version': 'Release', 'confluence-space': 'Space' };

interface DemoView {
  state: DemoState;
  artifacts: DemoArtifact[];
  steps: { id: string; label: string; done: boolean }[];
}

export function DemoTab({ projectKey, isAdmin, siteUrl, onReady }: { projectKey: string; isAdmin: boolean; siteUrl?: string; onReady: (targetKey?: string) => void }) {
  const state = useAsync(() => call<DemoView>('demo.state'), []);
  const [running, setRunning] = useState<string>();
  const [confirmCleanup, setConfirmCleanup] = useState(false);
  const [cleaning, setCleaning] = useState(false);
  const [report, setReport] = useState<CleanupReport>();
  const v = state.data;
  const otherProject = v?.state.projectKey && v.state.projectKey !== projectKey && v.state.status !== 'idle';

  const runAll = async () => {
    if (!v) return;
    setReport(undefined);
    try {
      let steps = v.steps;
      for (const s of steps) {
        if (s.done) continue;
        setRunning(s.id);
        const r = await call<{ state: DemoState; steps: DemoView['steps'] }>('demo.step', { projectKey, step: s.id });
        steps = r.steps;
        state.setData({ ...v, state: r.state, steps: r.steps });
      }
      await state.reload();
      notify('success', 'Demo scenario ready', 'Open the target issue to see the BLOCKED pre-flight, or explore the graph.');
      const fresh = await call<DemoView>('demo.state');
      onReady(fresh.state.issues.target?.key);
    } catch (e) {
      notify('error', 'Demo step failed', `${(e as Error).message} — click Run again to resume; completed steps are skipped.`);
      await state.reload();
    } finally {
      setRunning(undefined);
    }
  };

  const cleanup = async () => {
    setCleaning(true);
    try {
      const r = await call<CleanupReport>('demo.cleanup');
      setReport(r);
      notify(r.failures.length ? 'warning' : 'success', 'Demo data removed', `${r.deletedIssues.length} issues, ${r.deletedPages.length} pages${r.failures.length ? `, ${r.failures.length} failures` : ''}.`);
      await state.reload();
    } catch (e) {
      notify('error', 'Cleanup failed', (e as Error).message);
    } finally {
      setCleaning(false);
      setConfirmCleanup(false);
    }
  };

  if (!v) return state.error ? <SectionMessage appearance="error">{state.error.message}</SectionMessage> : <Skeleton height={320} />;
  const target = v.state.issues.target?.key;

  return (
    <div className="stack g24">
      <SectionMessage appearance="discovery" title="Judge Demo Mode">
        Seeds a realistic, cross-product payments scenario into <b>{projectKey}</b> using real Jira and Confluence APIs: 9 linked work items, an active SEV-1 incident, a release, a hard freeze window, three ADRs (one superseded), a postmortem and a runbook. Everything is labelled <code>blastradius-demo</code> and can be removed in one click.
      </SectionMessage>
      {!isAdmin ? <SectionMessage appearance="warning">Only project administrators can seed or clean up the demo.</SectionMessage> : null}
      {otherProject ? <SectionMessage appearance="warning">A demo already exists in project {v.state.projectKey}. Clean it up before seeding here.</SectionMessage> : null}

      <div className="grid cols-2">
        <div className="card flat stack g8">
          <div className="row between">
            <h3 className="row g8">
              <FlaskConical size={18} /> Scenario
            </h3>
            <Lozenge tone={v.state.status === 'ready' ? 'success' : v.state.status === 'idle' ? 'neutral' : 'info'} bold={v.state.status === 'ready'}>
              {v.state.status}
            </Lozenge>
          </div>
          <ol className="stack g4" style={{ listStyle: 'none', padding: 0, margin: 0 }}>
            {v.steps.map((s) => (
              <li key={s.id} className={`step${s.done ? ' done' : ''}${running === s.id ? ' active' : ''}`}>
                {running === s.id ? <Spinner /> : s.done ? <CheckCircle2 size={16} color="var(--br-success-text)" /> : <Circle size={16} color="var(--br-text-subtlest)" />}
                <span>{s.label}</span>
              </li>
            ))}
          </ol>
          <div className="row g8 wrap">
            {v.state.status !== 'ready' ? (
              <Button appearance="primary" disabled={!isAdmin || Boolean(otherProject)} loading={Boolean(running)} onClick={runAll}>
                <Play size={14} /> {v.state.completed.length ? 'Resume seeding' : 'Seed demo scenario'}
              </Button>
            ) : null}
            {target ? (
              <Button onClick={() => void openUrl(`${siteUrl ?? ''}/browse/${target}`)}>
                Open {target} <ExternalLink size={14} />
              </Button>
            ) : null}
            {target ? (
              <Button appearance={v.state.status === 'ready' ? 'primary' : 'default'} onClick={() => onReady(target)}>
                Show blast radius
              </Button>
            ) : null}
          </div>
          {v.state.warnings.length ? (
            <SectionMessage appearance="warning" title="Adapted to this site">
              <ul style={{ margin: 0, paddingLeft: 16 }}>
                {v.state.warnings.map((w) => (
                  <li key={w}>{w}</li>
                ))}
              </ul>
            </SectionMessage>
          ) : null}
        </div>
        <div className="card flat stack g8">
          <h3>What to look for</h3>
          <ol className="stack g8" style={{ margin: 0, paddingLeft: 20 }}>
            <li>
              <b>{target ?? 'The target issue'}</b> “Switch Payment Ledger to Async Eventual Consistency” is <b>BLOCKED</b>: SEV-1 incident on payments-ledger, ADR-014 forbids eventual consistency, and an open upstream blocker.
            </li>
            <li>The graph shows the payouts epic, finance export and owners 2 hops away, plus the FY27 reliability goal from Teamwork Graph.</li>
            <li>The backoff story is <b>SHIP WITH CAUTION</b>: it implements the postmortem’s fix but lands inside the year-end freeze.</li>
            <li>The CSV export change is <b>SAFE TO SHIP</b> — flagged, owned, reversible.</li>
            <li>Ask an agent to “approve a waiver”: it can only file a PENDING request; a human approves in the panel.</li>
            <li>
              <b>AI agents (MCP)</b> tab: seeding ran three real agent pre-flight calls — <code>claude-code</code> was stopped on {target ?? 'the target'} before writing any code.
            </li>
          </ol>
        </div>
      </div>

      <section className="stack g12">
        <div className="row between">
          <h3>Created artefacts ({v.artifacts.length})</h3>
          <Button appearance="danger" disabled={!isAdmin || (!v.artifacts.length && v.state.status === 'idle')} onClick={() => setConfirmCleanup(true)}>
            <Trash2 size={14} /> Clean up demo data
          </Button>
        </div>
        {v.artifacts.length ? (
          <ul className="artifact-list">
            {v.artifacts.map((a) => (
              <li key={a.id}>
                <span>
                  <Lozenge>{ARTIFACT_PRODUCT[a.product] ?? a.product}</Lozenge>
                </span>
                {a.url ? (
                  <button type="button" className="btn subtle compact" onClick={() => void openUrl(a.url!)}>
                    {a.label}
                  </button>
                ) : (
                  <span className="artifact-plain">{a.label}</span>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <span className="subtle">Nothing created yet.</span>
        )}
        {report ? (
          <SectionMessage appearance={report.failures.length ? 'warning' : 'success'} title="Cleanup report">
            Deleted {report.deletedIssues.length} issues, {report.deletedPages.length} pages{report.deletedVersion ? ', the demo release' : ''}; purged {report.rows.assessments} assessments, {report.rows.waivers} waivers, {report.rows.audit} audit rows, {report.rows.freezes} freezes.
            {report.keptSpace ? ` The space ${report.keptSpace} was kept.` : ''}
            {report.failures.length ? ` Failures: ${report.failures.join('; ')}` : ''}
          </SectionMessage>
        ) : null}
      </section>

      {confirmCleanup ? (
        <Modal
          title="Remove all demo data?"
          onClose={() => setConfirmCleanup(false)}
          footer={
            <>
              <Button appearance="subtle" onClick={() => setConfirmCleanup(false)}>
                Cancel
              </Button>
              <Button appearance="danger" loading={cleaning} onClick={cleanup}>
                Delete demo data
              </Button>
            </>
          }
        >
          <p>
            Deletes every Jira issue and Confluence page created by Judge Demo Mode (plus any issue labelled <code>blastradius-demo</code> in {v.state.projectKey ?? projectKey}), the demo release, and all demo-only BlastRadius records. Real data is never touched.
          </p>
        </Modal>
      ) : null}
    </div>
  );
}
