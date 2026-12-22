/**
 * MCP agent simulator: replays an AI coding agent session against BlastRadius's real MCP tool code
 * (`runTool`, the exact path Rovo and external MCP clients hit) on an in-memory Atlassian site seeded
 * with the Judge Demo scenario. No Atlassian login or network access is needed.
 *
 *   npm run simulate:mcp               # narrated session
 *   npm run simulate:mcp -- --tools    # print the MCP tools/list payload only
 *   npm run simulate:mcp -- --json     # machine-readable transcript
 *   npm run simulate:mcp -- --agent cursor
 *
 * Exits non-zero if any guardrail or expected decision does not hold, so it doubles as a smoke test.
 */
import { createHarness, seedDemo } from '../dev/harness';
import { runTool, TOOL_SPECS, type ToolName, type ToolResponse } from '../src/services/mcpTools';
import { uiHandlers } from '../src/services/uiApi';

const argv = process.argv.slice(2);
const flag = (name: string) => argv.includes(`--${name}`);
const option = (name: string, fallback: string) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] ? argv[i + 1]! : fallback;
};

const JSON_MODE = flag('json');
const AGENT = option('agent', 'claude-code');
const color = process.stdout.isTTY && !JSON_MODE && !process.env.NO_COLOR;
const paint = (code: string) => (s: string) => (color ? `\x1b[${code}m${s}\x1b[0m` : s);
const c = { dim: paint('2'), bold: paint('1'), red: paint('31'), green: paint('32'), yellow: paint('33'), blue: paint('34'), magenta: paint('35'), cyan: paint('36') };

/** MCP `tools/list` payload derived from the single source of truth (TOOL_SPECS). */
function toolsList() {
  return {
    tools: TOOL_SPECS.map((t) => ({
      name: t.name,
      title: t.title,
      description: t.description,
      annotations: { readOnlyHint: t.actionVerb === 'GET' },
      inputSchema: {
        type: 'object',
        properties: Object.fromEntries(Object.entries(t.inputs).map(([k, v]) => [k, { type: v.type, title: v.title, description: v.description }])),
        required: Object.entries(t.inputs)
          .filter(([, v]) => v.required)
          .map(([k]) => k),
        additionalProperties: false,
      },
    })),
  };
}

if (flag('tools')) {
  console.log(JSON.stringify(toolsList(), null, 2));
  process.exit(0);
}

const transcript: { step: string; tool?: string; input?: unknown; response?: unknown; expectation: string; passed: boolean }[] = [];
let failures = 0;

function say(line = '') {
  if (!JSON_MODE) console.log(line);
}

function decisionBadge(d?: string) {
  if (d === 'BLOCKED') return c.red(c.bold(` ${d} `));
  if (d === 'WARNED') return c.yellow(c.bold(` ${d} `));
  if (d === 'ALLOWED') return c.green(c.bold(` ${d} `));
  return c.dim(d ?? '—');
}

function check(step: string, expectation: string, passed: boolean, extra: Partial<(typeof transcript)[number]> = {}) {
  transcript.push({ step, expectation, passed, ...extra });
  if (!passed) failures++;
  say(`   ${passed ? c.green('✔') : c.red('✘')} ${c.dim('expect')} ${expectation}`);
}

async function main() {
  const h = createHarness();
  const agent = h.agent(AGENT);

  say(c.bold('BlastRadius · MCP agent simulator'));
  say(c.dim(`Real tool code (runTool) · in-memory Atlassian site ${h.site.baseUrl} · agent "${AGENT}"`));
  say();
  say(c.cyan('▸ tools/list'));
  for (const t of toolsList().tools) say(`   ${c.bold(t.name.padEnd(26))} ${t.annotations.readOnlyHint ? c.dim('read ') : c.magenta('write')}  required: ${t.inputSchema.required.join(', ') || '—'}`);
  say();

  say(c.cyan('▸ Seeding the Judge Demo scenario (Jira + Confluence + Teamwork Graph fixtures)…'));
  const state = await seedDemo(h);
  const target = state.issues.target!.key;
  const safe = state.issues.safe!.key;
  say(`   project ${h.site.project.key} · target change ${c.bold(target)} · ${Object.keys(state.issues).length} issues · ${Object.keys(state.pages).length} Confluence pages`);
  say();

  const sessionAuditIds = new Set<string>();
  const call = async (step: string, tool: ToolName, input: Record<string, unknown>, actor = agent): Promise<ToolResponse> => {
    say(c.cyan(`▸ ${step}`));
    say(`   ${c.dim('→')} ${c.bold(tool)} ${c.dim(JSON.stringify(input))}`);
    const r = await runTool(h.deps, actor, tool, { agentName: AGENT, ...input });
    sessionAuditIds.add(r.auditId);
    say(`   ${c.dim('←')} ${r.ok ? decisionBadge(r.decision) : c.red(`ERROR ${r.error?.code}`)} ${r.summary} ${c.dim(`(${r.latencyMs} ms, audit ${r.auditId})`)}`);
    return r;
  };

  // 1. Agent learns the architectural rules for the area it is about to touch.
  const adrs = await call('Agent asks which ADRs govern the code it will touch', 'get_active_adrs_for_scope', { scope: 'payments-ledger async settlement' });
  const adrList = (adrs.data?.adrs as { title: string; constraints?: { force: string; text: string }[] }[] | undefined) ?? [];
  for (const a of adrList.slice(0, 3)) say(`     ${c.blue('◆')} ${a.title}`);
  check('adrs', 'accepted ADR-014 returned; superseded ADR-003 ignored', adrList.some((a) => a.title.startsWith('ADR-014')) && !adrList.some((a) => a.title.startsWith('ADR-003')), { tool: 'get_active_adrs_for_scope', response: adrs });
  say();

  // 2. Pre-flight check with the agent's planned approach.
  const plannedChange = 'Make ledger writes asynchronous via an event queue; balances become eventually consistent.';
  const pre = await call('Agent runs a pre-flight check before writing code', 'check_ship_confidence', { issueKey: target, plannedChange, filesTouched: 'services/payments-ledger/writer.ts' });
  for (const line of ((pre.data?.instructions as string[] | undefined) ?? []).slice(0, 5)) say(`     ${line.startsWith('STOP') ? c.red(line) : c.dim(line)}`);
  check('preflight', 'decision is BLOCKED with a STOP instruction', pre.decision === 'BLOCKED' && String((pre.data?.instructions as string[])?.[0]).startsWith('STOP'), { tool: 'check_ship_confidence', response: pre });
  say();

  // 3. Blast radius graph.
  const graph = await call('Agent inspects the downstream blast radius', 'get_blast_radius_graph', { issueKey: target, maxNodes: 15 });
  const stats = graph.data?.stats as Record<string, number> | undefined;
  if (stats) say(`     ${c.dim('stats')} ${Object.entries(stats).map(([k, v]) => `${k}=${v}`).join(' · ')}`);
  for (const p of ((graph.data?.criticalPaths as string[] | undefined) ?? []).slice(0, 3)) say(`     ${c.red('⟶')} ${p}`);
  check('graph', 'graph has critical risk paths', ((graph.data?.criticalPaths as unknown[]) ?? []).length > 0, { tool: 'get_blast_radius_graph', response: graph });
  say();

  // 4. Guardrail: the agent tries to approve its own waiver.
  const sneaky = await call('Agent tries to self-approve a waiver (must be refused)', 'request_risk_waiver', { issueKey: target, justification: 'Tests pass locally, approving this myself to unblock the sprint.', approve: true });
  check('self-approve', 'refused with AGENT_CANNOT_APPROVE', !sneaky.ok && sneaky.error?.code === 'AGENT_CANNOT_APPROVE', { tool: 'request_risk_waiver', response: sneaky });
  say();

  // 5. Legitimate request: PENDING, hashed, posted to Jira for a human.
  const req = await call('Agent files a justified waiver request for a human', 'request_risk_waiver', { issueKey: target, justification: 'Regulator deadline on Friday; VP Payments accepts the residual risk and the rollback has been rehearsed.' });
  const waiverId = req.data?.waiverId as string | undefined;
  if (req.data) say(`     ${c.dim('status')} ${req.data.status} · ${c.dim('sha256')} ${String(req.data.integrityHash ?? '').slice(0, 16)}… · ${c.dim('Jira comment')} ${req.data.jiraCommentPosted ? 'posted' : 'not posted'}`);
  check('waiver-request', 'waiver is PENDING and needs human approval', req.ok && req.data?.status === 'PENDING' && req.data?.requiresHumanApproval === true, { tool: 'request_risk_waiver', response: req });
  say();

  // 6. Agent tries the UI resolver path too — still refused.
  say(c.cyan('▸ Agent tries to approve through the Jira UI resolver (must be refused)'));
  let uiRefused = false;
  try {
    await uiHandlers['waiver.decide']!(h.deps, { actor: agent }, { waiverId, decision: 'APPROVED' });
  } catch (err) {
    uiRefused = true;
    say(`   ${c.dim('←')} ${c.red('refused')} ${(err as Error).message}`);
  }
  check('ui-self-approve', 'UI resolver refuses agent approvals', uiRefused);
  say();

  // 7. A human project admin approves in the Jira issue panel.
  say(c.cyan(`▸ Human release manager (${h.human.displayName ?? h.human.accountId}) approves in the Jira panel`));
  const decided = (await uiHandlers['waiver.decide']!(h.deps, { actor: h.human }, { waiverId, decision: 'APPROVED', note: 'Approved for the regulator deadline; rollback owner on call.' })) as { waiver: { status: string; hash?: string } };
  say(`   ${c.dim('←')} waiver ${c.green(decided.waiver.status)}`);
  check('human-approve', 'human approval recorded', decided.waiver.status === 'APPROVED');
  say();

  // 8. Re-check: the waived blockers no longer stop the agent.
  const after = await call('Agent re-runs the pre-flight check', 'check_ship_confidence', { issueKey: target });
  check('recheck', 'no longer BLOCKED after human approval', after.ok && after.decision !== 'BLOCKED', { tool: 'check_ship_confidence', response: after });
  say();

  // 9. A safe change for contrast.
  const ok = await call('Agent checks an unrelated, additive change', 'check_ship_confidence', { issueKey: safe });
  check('safe', 'additive change is ALLOWED', ok.decision === 'ALLOWED', { tool: 'check_ship_confidence', response: ok });
  say();

  // 10. Go/No-Go brief to Confluence.
  const brief = await call('Agent publishes the Go/No-Go brief to Confluence', 'generate_release_brief', { issueKey: target });
  if (brief.data?.url) say(`     ${c.dim('page')} ${String(brief.data.url)}`);
  check('brief', 'Confluence brief created', brief.ok && brief.data?.created === true, { tool: 'generate_release_brief', response: brief });
  say();

  // Audit trail.
  const audit = await h.store.listAudit({ limit: 50 });
  const mine = audit.filter((e) => sessionAuditIds.has(e.id));
  say(c.cyan(`▸ Audit trail for this session (${mine.length}/${sessionAuditIds.size} tool calls persisted)`));
  for (const e of [...mine].reverse()) say(`   ${decisionBadge(e.decision).padEnd(color ? 20 : 9)} ${e.tool.padEnd(26)} ${c.dim(e.issueKey ?? e.scope ?? '')}`);
  check('audit', 'every agent call is audited', mine.length === sessionAuditIds.size && mine.every((e) => e.agentName === AGENT));
  say();

  const passed = transcript.filter((t) => t.passed).length;
  if (JSON_MODE) {
    console.log(JSON.stringify({ agent: AGENT, site: h.site.baseUrl, passed, failed: failures, transcript }, null, 2));
  } else {
    say(failures ? c.red(c.bold(`✘ ${failures} expectation(s) failed (${passed} passed)`)) : c.green(c.bold(`✔ All ${passed} guardrail expectations held`)));
  }
  process.exitCode = failures ? 1 : 0;
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
