/**
 * Judge Demo Mode — one-click scenario seeder & cleanup.
 *
 * Runs as discrete, idempotent steps so each resolver call stays well inside Forge's 25 s budget and the
 * UI can show real progress. Every artefact is recorded in `demo_artifacts` and labelled `blastradius-demo`.
 * Works on Jira-only, team-managed and company-managed projects by discovering issue types at runtime and
 * retrying creates without optional fields that a project's screens reject.
 */
import { addLabels, createPage, createSpace, deletePage, findPageByTitle, listSpaces, getSpaceByKey } from '../adapters/confluence';
import {
  createIssue,
  createRemoteLink,
  createVersion,
  deleteIssue,
  deleteVersion,
  findVersion,
  getCreatableIssueTypes,
  getProject,
  jqlString,
  linkIssues,
  searchIssues,
  type CreatableType,
} from '../adapters/jira';
import { textToAdf } from '../domain/adf';
import type { Actor, FreezeWindow } from '../domain/types';
import { describeError, HttpError } from '../platform/http';
import { indexPage } from './adrRegistry';
import { assessIssue } from './assessmentService';
import { runTool } from './mcpTools';
import { DEMO_BLOCKS, DEMO_ISSUES, DEMO_LABEL, DEMO_PAGES, DEMO_REMOTE_LINKS, DEMO_SPACE_KEY, DEMO_AGENT_SESSIONS, DEMO_VERSION_NAME, type DemoIssueSlug, type DemoIssueSpec, type DemoPageSlug } from './demoContent';
import { resolveSiteUrl, SETTINGS, type Deps } from './deps';

export const DEMO_STEPS = ['prepare', 'confluence', 'jira', 'links', 'context', 'assess'] as const;
export type DemoStep = (typeof DEMO_STEPS)[number];

export const STEP_LABELS: Record<DemoStep, string> = {
  prepare: 'Discover project, issue types, Confluence space & release',
  confluence: 'Create ADRs, postmortem & runbook in Confluence',
  jira: 'Create target change, blocker, incident & downstream epics',
  links: 'Wire blocking links and Jira → Confluence links',
  context: 'Configure change freeze and index Living ADRs',
  assess: 'Run first assessments and three real AI-agent pre-flight calls',
};

export interface DemoState {
  status: 'idle' | 'seeding' | 'ready' | 'partial';
  projectKey?: string;
  projectId?: string;
  spaceId?: string;
  spaceKey?: string;
  spaceCreated?: boolean;
  versionId?: string;
  versionName?: string;
  types?: Record<'epic' | 'story' | 'task' | 'bug' | 'incident', string>;
  pages: Partial<Record<DemoPageSlug, { id: string; url: string }>>;
  issues: Partial<Record<DemoIssueSlug, { key: string; id: string }>>;
  completed: DemoStep[];
  warnings: string[];
  startedAt?: number;
  updatedAt?: number;
}

const EMPTY: DemoState = { status: 'idle', pages: {}, issues: {}, completed: [], warnings: [] };

export async function getDemoState(deps: Deps): Promise<DemoState> {
  return { ...EMPTY, ...((await deps.store.getSetting<DemoState>(SETTINGS.demoState)) ?? {}) };
}

async function save(deps: Deps, s: DemoState): Promise<DemoState> {
  s.updatedAt = deps.now();
  await deps.store.setSetting(SETTINGS.demoState, s);
  return s;
}

function pickTypes(types: CreatableType[]): DemoState['types'] {
  const std = types.filter((t) => !t.subtask);
  const byName = (re: RegExp) => std.find((t) => re.test(t.name));
  const base = byName(/^story$/i) ?? byName(/^task$/i) ?? std.find((t) => (t.hierarchyLevel ?? 0) === 0) ?? std[0];
  if (!base) throw new Error('This project has no creatable issue types for your account.');
  const task = byName(/^task$/i) ?? base;
  const bug = byName(/^bug$/i) ?? task;
  return {
    epic: (byName(/^epic$/i) ?? std.find((t) => (t.hierarchyLevel ?? 0) === 1) ?? base).id,
    story: base.id,
    task: task.id,
    bug: bug.id,
    incident: (byName(/incident/i) ?? bug).id,
  };
}

/** Create an issue, dropping optional fields the project's create screen rejects. */
export async function createIssueResilient(deps: Deps, fields: Record<string, unknown>, warnings: string[], label: string): Promise<{ id: string; key: string }> {
  const optional = ['priority', 'fixVersions', 'parent', 'assignee'];
  let attempt = { ...fields };
  for (let i = 0; i < 3; i++) {
    try {
      return await createIssue(deps.jira, attempt);
    } catch (err) {
      if (!(err instanceof HttpError) || err.status !== 400) throw err;
      let rejected: string[] = [];
      try {
        rejected = Object.keys((JSON.parse(err.body) as { errors?: Record<string, string> }).errors ?? {});
      } catch {
        /* fall through */
      }
      const drop = rejected.filter((f) => optional.includes(f));
      const toDrop = drop.length ? drop : optional.filter((f) => f in attempt);
      if (!toDrop.length) throw err;
      warnings.push(`${label}: created without ${toDrop.join(', ')} (not on this project's create screen).`);
      attempt = Object.fromEntries(Object.entries(attempt).filter(([k]) => !toDrop.includes(k)));
    }
  }
  return createIssue(deps.jira, attempt);
}

function addDays(now: number, days: number): string {
  return new Date(now + days * 86_400_000).toISOString().slice(0, 10);
}

async function record(deps: Deps, id: string, product: 'jira' | 'confluence' | 'jira-version' | 'confluence-space', ref: string, label: string, url?: string) {
  await deps.store.recordDemoArtifact({ id, product, ref, label, url, createdAt: deps.now() });
}

export async function runDemoStep(deps: Deps, actor: Actor, projectKey: string, step: DemoStep): Promise<DemoState> {
  let s = await getDemoState(deps);
  if (s.projectKey && s.projectKey !== projectKey && s.status !== 'idle') {
    throw new Error(`A demo scenario already exists in project ${s.projectKey}. Clean it up first.`);
  }
  if (s.completed.includes(step)) return s; // idempotent
  const siteUrl = await resolveSiteUrl(deps);
  s.status = 'seeding';
  s.startedAt ??= deps.now();
  s.projectKey = projectKey;

  switch (step) {
    case 'prepare': {
      const project = await getProject(deps.jira, projectKey);
      s.projectId = project.id;
      s.types = pickTypes(await getCreatableIssueTypes(deps.jira, projectKey));
      // Confluence space: reuse BRDEMO, else first global space, else create BRDEMO.
      try {
        const existing = (await getSpaceByKey(deps.confluence, DEMO_SPACE_KEY)) ?? (await listSpaces(deps.confluence, 25)).find((sp) => sp.type === 'global');
        if (existing) {
          s.spaceId = existing.id;
          s.spaceKey = existing.key;
        } else {
          const created = await createSpace(deps.confluence, DEMO_SPACE_KEY, 'BlastRadius Demo — Payments Platform', 'Demo content created by BlastRadius Judge Demo Mode.');
          s.spaceId = created.id;
          s.spaceKey = created.key;
          s.spaceCreated = true;
          await record(deps, `space:${created.id}`, 'confluence-space', created.key, created.name);
        }
      } catch (err) {
        s.warnings.push(`Confluence unavailable (${describeError(err)}) — the scenario will run with Jira context only.`);
      }
      try {
        const existing = await findVersion(deps.jira, projectKey, DEMO_VERSION_NAME);
        const v = existing ?? (await createVersion(deps.jira, project.id, DEMO_VERSION_NAME, addDays(deps.now(), 4), 'Year-end payments release (BlastRadius demo).'));
        s.versionId = v.id;
        s.versionName = v.name;
        if (!existing) await record(deps, `version:${v.id}`, 'jira-version', v.id, v.name);
      } catch (err) {
        s.warnings.push(`Release "${DEMO_VERSION_NAME}" not created (${describeError(err)}; needs project admin). Freeze-window release checks will be skipped.`);
      }
      break;
    }
    case 'confluence': {
      if (!s.spaceId) {
        s.warnings.push('Skipped Confluence pages: no space available.');
        break;
      }
      for (const spec of DEMO_PAGES) {
        if (s.pages[spec.slug]) continue;
        try {
          const existing = await findPageByTitle(deps.confluence, s.spaceId, spec.title);
          const page = existing ? { id: existing.id, url: `${siteUrl}/wiki/pages/viewpage.action?pageId=${existing.id}` } : await createPage(deps.confluence, siteUrl, { spaceId: s.spaceId, title: spec.title, storage: spec.storage });
          s.pages[spec.slug] = { id: page.id, url: page.url };
          if (!existing) await record(deps, `page:${page.id}`, 'confluence', page.id, spec.title, page.url);
          await save(deps, s);
          try {
            await addLabels(deps.confluence, page.id, spec.labels);
          } catch (err) {
            s.warnings.push(`Labels not added to "${spec.title}": ${describeError(err)}`);
          }
        } catch (err) {
          s.warnings.push(`Page "${spec.title}" not created: ${describeError(err)}`);
        }
      }
      break;
    }
    case 'jira': {
      if (!s.types) throw new Error('Run the prepare step first.');
      const typeFor = (k: DemoIssueSpec['kind']) => s.types![k === 'story' ? 'story' : k];
      const ordered = [...DEMO_ISSUES].sort((a, b) => Number(Boolean(a.parent)) - Number(Boolean(b.parent)));
      for (const spec of ordered) {
        if (s.issues[spec.slug]) continue;
        const fields: Record<string, unknown> = {
          project: { key: projectKey },
          summary: spec.summary,
          issuetype: { id: typeFor(spec.kind) },
          labels: spec.labels,
          description: textToAdf(spec.description),
          priority: { name: spec.priority },
        };
        if (spec.fixVersion && s.versionId) fields.fixVersions = [{ id: s.versionId }];
        if (spec.parent && s.issues[spec.parent] && s.types.epic !== s.types.story) fields.parent = { key: s.issues[spec.parent]!.key };
        if (spec.assignToMe && actor.accountId) fields.assignee = { accountId: actor.accountId };
        const created = await createIssueResilient(deps, fields, s.warnings, spec.summary);
        s.issues[spec.slug] = created;
        await record(deps, `issue:${created.key}`, 'jira', created.key, spec.summary, `${siteUrl}/browse/${created.key}`);
        await save(deps, s); // checkpoint so a retry never duplicates issues
      }
      break;
    }
    case 'links': {
      const key = (slug: DemoIssueSlug) => s.issues[slug]?.key;
      for (const [from, to] of DEMO_BLOCKS) {
        const a = key(from);
        const b = key(to);
        if (!a || !b) continue;
        try {
          await linkIssues(deps.jira, 'Blocks', a, b);
        } catch (err) {
          s.warnings.push(`Link ${a} blocks ${b} failed: ${describeError(err)}`);
        }
      }
      for (const [issue, page] of DEMO_REMOTE_LINKS) {
        const k = key(issue);
        const p = s.pages[page];
        if (!k || !p) continue;
        const spec = DEMO_PAGES.find((x) => x.slug === page)!;
        try {
          await createRemoteLink(deps.jira, k, { url: p.url, title: spec.title, globalId: `appId=blastradius&pageId=${p.id}`, summary: 'Linked by BlastRadius demo' });
        } catch (err) {
          s.warnings.push(`Confluence link on ${k} failed: ${describeError(err)}`);
        }
      }
      break;
    }
    case 'context': {
      const now = deps.now();
      const freeze: FreezeWindow = {
        id: 'demo-year-end-freeze',
        name: 'Year-End Payments Freeze',
        startsAt: now + 2 * 86_400_000,
        endsAt: now + 12 * 86_400_000,
        enforcement: 'hard',
        reason: 'Peak holiday volume: no changes to payments-ledger or settlement without a VP-approved waiver.',
        projectKeys: [projectKey],
        services: ['payments-ledger', 'settlement'],
        createdBy: actor.accountId,
        createdAt: now,
        isDemo: true,
      };
      await deps.store.saveFreezeWindow(freeze);
      for (const slug of ['adr014', 'adr009', 'adr003', 'postmortem'] as DemoPageSlug[]) {
        const p = s.pages[slug];
        if (!p) continue;
        try {
          await indexPage(deps, p.id);
        } catch (err) {
          s.warnings.push(`Registry index of ${slug} failed: ${describeError(err)}`);
        }
      }
      break;
    }
    case 'assess': {
      const keys = (['target', 'safe', 'caution'] as DemoIssueSlug[]).map((k) => s.issues[k]?.key).filter((k): k is string => Boolean(k));
      const settled = await Promise.allSettled(keys.map((k) => assessIssue(deps, k, { trigger: 'manual' })));
      settled.forEach((r, i) => {
        if (r.status === 'rejected') s.warnings.push(`Assessment of ${keys[i]} failed: ${describeError(r.reason)}`);
      });
      // Real agent sessions through the MCP tool path; they land in the audit trail flagged as demo data.
      for (const session of DEMO_AGENT_SESSIONS) {
        const issueKey = session.issue ? s.issues[session.issue]?.key : undefined;
        if (session.issue && !issueKey) continue;
        const input: Record<string, unknown> = { agentName: session.agentName };
        if (issueKey) input.issueKey = issueKey;
        if (session.scope) input.scope = session.scope;
        if (session.plannedChange) input.plannedChange = session.plannedChange;
        if (session.filesTouched) input.filesTouched = session.filesTouched;
        const res = await runTool(deps, { accountId: actor.accountId, channel: 'agent', agentName: session.agentName }, session.tool, input, { isDemo: true });
        if (!res.ok) s.warnings.push(`Agent session ${session.agentName}/${session.tool} failed: ${res.error?.message ?? res.summary}`);
      }
      break;
    }
  }
  s.completed = [...new Set([...s.completed, step])];
  if (DEMO_STEPS.every((x) => s.completed.includes(x))) s.status = 'ready';
  s = await save(deps, s);
  return s;
}

export interface CleanupReport {
  deletedIssues: string[];
  deletedPages: string[];
  deletedVersion: boolean;
  rows: Awaited<ReturnType<Deps['store']['purgeDemoRows']>>;
  failures: string[];
  keptSpace?: string;
}

export async function cleanupDemo(deps: Deps): Promise<CleanupReport> {
  const s = await getDemoState(deps);
  const siteUrl = await resolveSiteUrl(deps);
  const artifacts = await deps.store.listDemoArtifacts();
  const report: CleanupReport = { deletedIssues: [], deletedPages: [], deletedVersion: false, rows: { assessments: 0, waivers: 0, audit: 0, freezes: 0, rules: 0, registry: 0 }, failures: [] };

  // Issues: recorded artefacts plus anything else carrying the demo label (e.g. a partially failed seed).
  const issueKeys = new Set(artifacts.filter((a) => a.product === 'jira').map((a) => a.ref));
  if (s.projectKey) {
    try {
      for (const i of await searchIssues(deps.jira, `project = ${jqlString(s.projectKey)} AND labels = ${jqlString(DEMO_LABEL)}`, siteUrl, 50)) issueKeys.add(i.key);
    } catch (err) {
      report.failures.push(`Label search failed: ${describeError(err)}`);
    }
  }
  // Delete children before parents (epic last) to avoid hierarchy errors.
  const epicKey = s.issues.epic?.key;
  for (const key of [...issueKeys].sort((a, b) => Number(a === epicKey) - Number(b === epicKey))) {
    try {
      await deleteIssue(deps.jira, key);
      report.deletedIssues.push(key);
    } catch (err) {
      if (err instanceof HttpError && err.status === 404) report.deletedIssues.push(key);
      else report.failures.push(`${key}: ${describeError(err)}`);
    }
    await deps.store.deleteDemoArtifact(`issue:${key}`);
  }
  for (const a of artifacts.filter((x) => x.product === 'confluence')) {
    try {
      await deletePage(deps.confluence, a.ref);
      report.deletedPages.push(a.label);
    } catch (err) {
      if (err instanceof HttpError && err.status === 404) report.deletedPages.push(a.label);
      else report.failures.push(`${a.label}: ${describeError(err)}`);
    }
    await deps.store.deleteDemoArtifact(a.id);
  }
  for (const a of artifacts.filter((x) => x.product === 'jira-version')) {
    try {
      await deleteVersion(deps.jira, a.ref);
      report.deletedVersion = true;
    } catch (err) {
      if (err instanceof HttpError && err.status === 404) report.deletedVersion = true;
      else report.failures.push(`Release ${a.label}: ${describeError(err)}`);
    }
    await deps.store.deleteDemoArtifact(a.id);
  }
  const space = artifacts.find((x) => x.product === 'confluence-space');
  if (space) {
    // Spaces are never deleted automatically: they may now contain the judge's own pages.
    report.keptSpace = space.ref;
    await deps.store.deleteDemoArtifact(space.id);
  }
  report.rows = await deps.store.purgeDemoRows();
  await deps.store.setSetting(SETTINGS.demoState, { ...EMPTY, updatedAt: deps.now() });
  return report;
}
