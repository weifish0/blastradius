/**
 * DEV / TEST ONLY — an in-memory Atlassian site (Jira Cloud REST v3, Jira Service Management probe,
 * Confluence REST v1 + v2, Teamwork Graph GraphQL) that implements exactly the routes BlastRadius uses.
 *
 * It is never imported from `src/` (production code), only from tests, the local preview harness and the
 * MCP simulator. It reproduces the platform behaviours that matter for correctness:
 *   - Jira's inverted issue-link naming (POST inwardIssue=A, outwardIssue=B ⇒ "A blocks B"),
 *   - JQL / CQL boolean expressions (AND / OR / NOT / parentheses, =, !=, ~, in, not in, ORDER BY),
 *   - Confluence v2 optimistic version checks (409 on a stale version),
 *   - create-screen field rejections (400 with `errors{}`), and
 *   - fault injection (any route can be forced to 401/403/404/429/500) for graceful-degradation tests.
 */
import { adfToText } from '../src/domain/adf';
import type { GraphHttp, GraphResult, HttpResult, ProductHttp, RequestInit } from '../src/platform/http';

/* eslint-disable @typescript-eslint/no-explicit-any */

export interface FakeUser {
  accountId: string;
  displayName: string;
}

interface FakeIssue {
  id: string;
  key: string;
  projectKey: string;
  summary: string;
  description: unknown;
  status: string;
  statusCategory: 'new' | 'indeterminate' | 'done';
  priority?: string;
  issueTypeId: string;
  labels: string[];
  components: string[];
  assignee?: FakeUser;
  reporter?: FakeUser;
  fixVersionIds: string[];
  parentKey?: string;
  created: string;
  updated: string;
  duedate?: string;
}

interface FakeLink {
  id: string;
  type: string;
  /** "<from> <outward phrase> <to>", e.g. from=A blocks to=B. */
  from: string;
  to: string;
}

interface FakeIssueType {
  id: string;
  name: string;
  subtask: boolean;
  hierarchyLevel: number;
}

interface FakeProject {
  id: string;
  key: string;
  name: string;
  projectTypeKey: 'software' | 'service_desk' | 'business';
}

interface FakeVersion {
  id: string;
  projectId: string;
  name: string;
  releaseDate?: string;
  released: boolean;
  description?: string;
}

interface FakeSpace {
  id: string;
  key: string;
  name: string;
  type: 'global' | 'personal';
}

interface FakePage {
  id: string;
  spaceId: string;
  title: string;
  storage: string;
  labels: string[];
  version: number;
  createdAt: string;
  parentId?: string;
}

export interface Fault {
  product: 'jira' | 'confluence';
  /** Matched against "<METHOD> <path>". */
  match: RegExp;
  status: number;
  body?: string;
  /** Number of times to fire (default: forever). */
  times?: number;
}

export interface FakeSiteOptions {
  baseUrl?: string;
  cloudId?: string;
  projectKey?: string;
  projectName?: string;
  /** Jira Service Management installed (servicedesk probe answers 200). Default false. */
  jsm?: boolean;
  /** Project offers an "Incident" issue type. Default true. */
  incidentType?: boolean;
  /** Field names the create screen rejects with HTTP 400 (e.g. ['priority']). */
  rejectCreateFields?: string[];
  /** Confluence product installed. Default true. */
  confluence?: boolean;
  /** Calling user administers the project (mypermissions). Default true. */
  admin?: boolean;
  me?: FakeUser;
  clock?: () => number;
}

const LINK_TYPES: Record<string, { inward: string; outward: string }> = {
  Blocks: { inward: 'is blocked by', outward: 'blocks' },
  Relates: { inward: 'relates to', outward: 'relates to' },
  Duplicate: { inward: 'is duplicated by', outward: 'duplicates' },
  Cloners: { inward: 'is cloned by', outward: 'clones' },
};

const PRIORITY_ORDER = ['Highest', 'High', 'Medium', 'Low', 'Lowest'];

function response(status: number, body?: unknown): HttpResult {
  const text = body === undefined ? '' : typeof body === 'string' ? body : JSON.stringify(body);
  return {
    status,
    ok: status >= 200 && status < 300,
    json: async <T>() => (text ? JSON.parse(text) : undefined) as T,
    text: async () => text,
  };
}

/* ---------------------------------------------------------------- query language (JQL / CQL) */

type Token = { t: 'id' | 'str' | 'op' | 'lp' | 'rp' | 'comma' | 'kw'; v: string };

function tokenize(input: string): Token[] {
  const out: Token[] = [];
  let i = 0;
  while (i < input.length) {
    const c = input[i]!;
    if (/\s/.test(c)) {
      i++;
      continue;
    }
    if (c === '"' || c === "'") {
      let v = '';
      i++;
      while (i < input.length && input[i] !== c) {
        if (input[i] === '\\' && i + 1 < input.length) i++;
        v += input[i];
        i++;
      }
      i++;
      out.push({ t: 'str', v });
      continue;
    }
    if (c === '(') {
      out.push({ t: 'lp', v: c });
      i++;
      continue;
    }
    if (c === ')') {
      out.push({ t: 'rp', v: c });
      i++;
      continue;
    }
    if (c === ',') {
      out.push({ t: 'comma', v: c });
      i++;
      continue;
    }
    if (c === '!' && input[i + 1] === '=') {
      out.push({ t: 'op', v: '!=' });
      i += 2;
      continue;
    }
    if (c === '=' || c === '~') {
      out.push({ t: 'op', v: c });
      i++;
      continue;
    }
    let v = '';
    while (i < input.length && /[^\s()=,~!"']/.test(input[i]!)) v += input[i++];
    const up = v.toUpperCase();
    if (['AND', 'OR', 'NOT', 'IN', 'ORDER', 'BY', 'ASC', 'DESC'].includes(up)) out.push({ t: 'kw', v: up });
    else out.push({ t: 'id', v });
  }
  return out;
}

export type Predicate<T> = (field: string, op: '=' | '!=' | '~' | 'in' | 'not in', values: string[], item: T) => boolean;

/** Parse and evaluate a JQL/CQL where-clause against an item. ORDER BY is stripped. */
export function compileQuery<T>(query: string, atom: Predicate<T>): (item: T) => boolean {
  const all = tokenize(query);
  const orderAt = all.findIndex((t, idx) => t.t === 'kw' && t.v === 'ORDER' && all[idx + 1]?.v === 'BY');
  const tokens = orderAt >= 0 ? all.slice(0, orderAt) : all;
  let pos = 0;
  const peek = () => tokens[pos];
  const next = () => tokens[pos++];

  type Node = (item: T) => boolean;
  const parseOr = (): Node => {
    let left = parseAnd();
    while (peek()?.t === 'kw' && peek()!.v === 'OR') {
      next();
      const l = left;
      const r = parseAnd();
      left = (x) => l(x) || r(x);
    }
    return left;
  };
  const parseAnd = (): Node => {
    let left = parseUnary();
    while (peek()?.t === 'kw' && peek()!.v === 'AND') {
      next();
      const l = left;
      const r = parseUnary();
      left = (x) => l(x) && r(x);
    }
    return left;
  };
  const parseUnary = (): Node => {
    if (peek()?.t === 'kw' && peek()!.v === 'NOT') {
      next();
      const inner = parseUnary();
      return (x) => !inner(x);
    }
    if (peek()?.t === 'lp') {
      next();
      const inner = parseOr();
      if (next()?.t !== 'rp') throw new Error(`Query syntax error: missing ')' in ${query}`);
      return inner;
    }
    return parseAtom();
  };
  const value = (): string => {
    const tok = next();
    if (!tok || (tok.t !== 'id' && tok.t !== 'str')) throw new Error(`Query syntax error near position ${pos} in ${query}`);
    return tok.v;
  };
  const parseAtom = (): Node => {
    const field = value();
    const tok = next();
    if (!tok) throw new Error(`Query syntax error: dangling field ${field}`);
    let op: '=' | '!=' | '~' | 'in' | 'not in';
    if (tok.t === 'op') op = tok.v as '=' | '!=' | '~';
    else if (tok.t === 'kw' && tok.v === 'IN') op = 'in';
    else if (tok.t === 'kw' && tok.v === 'NOT' && peek()?.v === 'IN') {
      next();
      op = 'not in';
    } else throw new Error(`Query syntax error: unexpected ${tok.v} after ${field}`);
    let values: string[];
    if (op === 'in' || op === 'not in') {
      if (next()?.t !== 'lp') throw new Error(`Query syntax error: expected ( after IN`);
      values = [];
      while (peek() && peek()!.t !== 'rp') {
        if (peek()!.t === 'comma') {
          next();
          continue;
        }
        values.push(value());
      }
      next();
    } else values = [value()];
    const f = field;
    const o = op;
    return (x) => atom(f, o, values, x);
  };
  const root = tokens.length ? parseOr() : () => true;
  if (pos < tokens.length) throw new Error(`Query syntax error: unexpected '${tokens[pos]!.v}' in ${query}`);
  return root;
}

const words = (s: string) => s.toLowerCase().match(/[a-z0-9]+/g) ?? [];

/** CQL `text ~ "a b"`: every term must appear (prefix match, mimicking Confluence stemming). */
function textMatches(haystack: string, needle: string): boolean {
  const hay = words(haystack);
  return words(needle).every((w) => hay.some((h) => h.startsWith(w.slice(0, Math.max(4, w.length - 2)))));
}

/* ---------------------------------------------------------------- the site */

export class FakeAtlassianSite {
  readonly baseUrl: string;
  readonly cloudId: string;
  readonly me: FakeUser;
  readonly users: FakeUser[];
  readonly project: FakeProject;
  readonly issueTypes: FakeIssueType[];
  readonly issues = new Map<string, FakeIssue>();
  readonly links: FakeLink[] = [];
  readonly remoteLinks = new Map<string, any[]>();
  readonly comments = new Map<string, any[]>();
  readonly versions: FakeVersion[] = [];
  readonly spaces: FakeSpace[] = [];
  readonly pages = new Map<string, FakePage>();
  readonly faults: Fault[] = [];
  readonly requestLog: string[] = [];
  /** Teamwork Graph fixtures. */
  readonly goals = new Map<string, { id: string; name: string; url?: string }[]>();
  readonly teams = new Map<string, { id: string; displayName: string }[]>();
  readonly contributors = new Map<string, FakeUser[]>();
  graphMode: 'ok' | 'schema-drift' | 'auth' | 'not-enabled' | 'rate-limit' | 'throw' | 'hang' = 'ok';
  readonly graphLog: { operationName: string; variables: Record<string, unknown>; query: string }[] = [];

  private seq = 10_000;
  private issueSeq = 0;
  private readonly opts: Required<Pick<FakeSiteOptions, 'jsm' | 'incidentType' | 'rejectCreateFields' | 'confluence'>>;
  /** Whether the calling user administers the project (drives /mypermissions). */
  admin: boolean;
  private readonly clock: () => number;

  constructor(options: FakeSiteOptions = {}) {
    this.baseUrl = options.baseUrl ?? 'https://blastradius-demo.atlassian.net';
    this.cloudId = options.cloudId ?? 'a1b2c3d4-0000-4000-8000-00000000c10d';
    this.me = options.me ?? { accountId: '712020:release-manager', displayName: 'Riley Release-Manager' };
    this.users = [this.me, { accountId: '712020:ledger-architect', displayName: 'Ana Architect' }, { accountId: '712020:payments-sre', displayName: 'Sam SRE' }];
    this.clock = options.clock ?? Date.now;
    this.opts = {
      jsm: options.jsm ?? false,
      incidentType: options.incidentType ?? true,
      rejectCreateFields: options.rejectCreateFields ?? [],
      confluence: options.confluence ?? true,
    };
    this.admin = options.admin ?? true;
    this.project = { id: '10001', key: options.projectKey ?? 'PAY', name: options.projectName ?? 'Payments Platform', projectTypeKey: 'software' };
    this.issueTypes = [
      { id: '10000', name: 'Epic', subtask: false, hierarchyLevel: 1 },
      { id: '10001', name: 'Story', subtask: false, hierarchyLevel: 0 },
      { id: '10002', name: 'Task', subtask: false, hierarchyLevel: 0 },
      { id: '10003', name: 'Bug', subtask: false, hierarchyLevel: 0 },
      { id: '10004', name: 'Sub-task', subtask: true, hierarchyLevel: -1 },
    ];
    if (this.opts.incidentType) this.issueTypes.push({ id: '10005', name: 'Incident', subtask: false, hierarchyLevel: 0 });
    this.spaces.push({ id: '98001', key: 'ENG', name: 'Engineering', type: 'global' });
  }

  /* ------------------------------------------------------------ ports */

  readonly jira: ProductHttp = { request: (path, init) => this.handle('jira', path, init) };
  readonly confluence: ProductHttp = { request: (path, init) => this.handle('confluence', path, init) };
  readonly graph: GraphHttp = { query: (q, v, op) => this.graphQuery(q, v, op) };

  fault(f: Fault): this {
    this.faults.push(f);
    return this;
  }

  clearFaults(): void {
    this.faults.length = 0;
  }

  private nextId(): string {
    return String(++this.seq);
  }

  private iso(): string {
    return new Date(this.clock()).toISOString();
  }

  /* ------------------------------------------------------------ fixture helpers (tests) */

  addIssue(input: Partial<Omit<FakeIssue, 'id' | 'key'>> & { summary: string; type?: string; key?: string }): FakeIssue {
    const type = this.issueTypes.find((t) => t.name === (input.type ?? 'Story')) ?? this.issueTypes[1]!;
    const n = input.key ? Number(input.key.split('-')[1]) : ++this.issueSeq;
    this.issueSeq = Math.max(this.issueSeq, n);
    const key = input.key ?? `${this.project.key}-${n}`;
    const issue: FakeIssue = {
      id: this.nextId(),
      key,
      projectKey: this.project.key,
      summary: input.summary,
      description: input.description ?? '',
      status: input.status ?? 'To Do',
      statusCategory: input.statusCategory ?? 'new',
      priority: input.priority ?? 'Medium',
      issueTypeId: type.id,
      labels: input.labels ?? [],
      components: input.components ?? [],
      assignee: input.assignee,
      reporter: input.reporter ?? this.me,
      fixVersionIds: input.fixVersionIds ?? [],
      parentKey: input.parentKey,
      created: input.created ?? this.iso(),
      updated: input.updated ?? this.iso(),
      duedate: input.duedate,
    };
    this.issues.set(key, issue);
    return issue;
  }

  /** `from` <outward phrase> `to` — e.g. addLink('Blocks', 'PAY-1', 'PAY-2') ⇒ PAY-1 blocks PAY-2. */
  addLink(type: string, from: string, to: string): void {
    this.links.push({ id: this.nextId(), type, from, to });
  }

  addPage(input: { title: string; storage: string; labels?: string[]; spaceKey?: string; createdAt?: string }): FakePage {
    const space = this.spaces.find((s) => s.key === (input.spaceKey ?? 'ENG')) ?? this.spaces[0]!;
    const page: FakePage = { id: this.nextId(), spaceId: space.id, title: input.title, storage: input.storage, labels: (input.labels ?? []).map((l) => l.toLowerCase()), version: 1, createdAt: input.createdAt ?? this.iso() };
    this.pages.set(page.id, page);
    return page;
  }

  addVersion(name: string, releaseDate?: string): FakeVersion {
    const v: FakeVersion = { id: this.nextId(), projectId: this.project.id, name, releaseDate, released: false };
    this.versions.push(v);
    return v;
  }

  setStatus(key: string, status: string, category: FakeIssue['statusCategory']): void {
    const i = this.issues.get(key);
    if (!i) throw new Error(`No issue ${key}`);
    i.status = status;
    i.statusCategory = category;
    i.updated = this.iso();
  }

  issueKeysWithLabel(label: string): string[] {
    return [...this.issues.values()].filter((i) => i.labels.includes(label)).map((i) => i.key);
  }

  /* ------------------------------------------------------------ dispatch */

  private async handle(product: 'jira' | 'confluence', rawPath: string, init: RequestInit = {}): Promise<HttpResult> {
    const method = init.method ?? 'GET';
    const [path = '', query = ''] = rawPath.split('?');
    const params = new URLSearchParams(query);
    const sig = `${method} ${path}`;
    this.requestLog.push(`${product} ${sig}`);
    const fault = this.faults.find((f) => f.product === product && f.match.test(sig) && (f.times === undefined || f.times > 0));
    if (fault) {
      if (fault.times !== undefined) fault.times--;
      return response(fault.status, fault.body ?? { errorMessages: [`Injected fault ${fault.status}`] });
    }
    try {
      if (product === 'confluence') {
        if (!this.opts.confluence) return response(404, { message: 'Confluence is not installed on this site' });
        return this.confluenceRoute(method, path, params, init.body);
      }
      return this.jiraRoute(method, path, params, init.body);
    } catch (err) {
      return response(400, { errorMessages: [(err as Error).message] });
    }
  }

  /* ------------------------------------------------------------ Jira */

  private typeOf(issue: FakeIssue): FakeIssueType {
    return this.issueTypes.find((t) => t.id === issue.issueTypeId) ?? this.issueTypes[1]!;
  }

  private shallow(issue: FakeIssue): any {
    const t = this.typeOf(issue);
    return {
      id: issue.id,
      key: issue.key,
      fields: {
        summary: issue.summary,
        status: { name: issue.status, statusCategory: { key: issue.statusCategory } },
        priority: issue.priority ? { name: issue.priority } : undefined,
        issuetype: { id: t.id, name: t.name, subtask: t.subtask, hierarchyLevel: t.hierarchyLevel },
      },
    };
  }

  private issueJson(issue: FakeIssue, fields?: string[]): any {
    const t = this.typeOf(issue);
    const all: Record<string, unknown> = {
      summary: issue.summary,
      description: issue.description,
      status: { name: issue.status, statusCategory: { key: issue.statusCategory } },
      priority: issue.priority ? { name: issue.priority } : null,
      issuetype: { id: t.id, name: t.name, subtask: t.subtask, hierarchyLevel: t.hierarchyLevel },
      labels: [...issue.labels],
      components: issue.components.map((name) => ({ name })),
      assignee: issue.assignee ? { ...issue.assignee } : null,
      reporter: issue.reporter ? { ...issue.reporter } : null,
      project: { id: this.project.id, key: this.project.key, name: this.project.name, projectTypeKey: this.project.projectTypeKey },
      created: issue.created,
      updated: issue.updated,
      duedate: issue.duedate ?? null,
      fixVersions: issue.fixVersionIds.map((id) => this.versions.find((v) => v.id === id)).filter(Boolean).map((v) => ({ id: v!.id, name: v!.name, released: v!.released, releaseDate: v!.releaseDate })),
      parent: issue.parentKey && this.issues.has(issue.parentKey) ? this.shallow(this.issues.get(issue.parentKey)!) : undefined,
      subtasks: [...this.issues.values()].filter((c) => c.parentKey === issue.key && this.typeOf(c).subtask).map((c) => this.shallow(c)),
      issuelinks: this.links
        .filter((l) => l.from === issue.key || l.to === issue.key)
        .map((l) => {
          const lt = LINK_TYPES[l.type] ?? { inward: 'relates to', outward: 'relates to' };
          const type = { name: l.type, inward: lt.inward, outward: lt.outward };
          // From A's view (A blocks B): outwardIssue = B. From B's view: inwardIssue = A.
          if (l.from === issue.key) return { id: l.id, type, outwardIssue: this.shallow(this.issues.get(l.to)!) };
          return { id: l.id, type, inwardIssue: this.shallow(this.issues.get(l.from)!) };
        })
        .filter((l) => (l.outwardIssue ?? l.inwardIssue)?.key),
    };
    const picked = fields?.length ? Object.fromEntries(Object.entries(all).filter(([k]) => fields.includes(k))) : all;
    return { id: issue.id, key: issue.key, fields: picked };
  }

  private jqlPredicate: Predicate<FakeIssue> = (field, op, values, issue) => {
    const f = field.toLowerCase();
    const lower = values.map((v) => v.toLowerCase());
    let actual: string[];
    switch (f) {
      case 'project':
        actual = [issue.projectKey, this.project.id];
        break;
      case 'labels':
        actual = issue.labels;
        break;
      case 'issuetype':
      case 'type':
        actual = [this.typeOf(issue).name];
        break;
      case 'statuscategory': {
        const names = { new: 'To Do', indeterminate: 'In Progress', done: 'Done' } as const;
        actual = [names[issue.statusCategory], issue.statusCategory];
        break;
      }
      case 'status':
        actual = [issue.status];
        break;
      case 'parent':
        actual = issue.parentKey ? [issue.parentKey] : [];
        break;
      case 'id':
        actual = [issue.id];
        break;
      case 'key':
      case 'issuekey':
        actual = [issue.key];
        break;
      case 'fixversion':
        actual = issue.fixVersionIds.flatMap((id) => {
          const v = this.versions.find((x) => x.id === id);
          return v ? [v.name, v.id] : [];
        });
        break;
      case 'priority':
        actual = issue.priority ? [issue.priority] : [];
        break;
      case 'summary':
      case 'text':
        return op === '~' ? textMatches(`${issue.summary} ${adfToText(issue.description)}`, values[0] ?? '') : false;
      default:
        throw new Error(`Field '${field}' does not exist or you do not have permission to view it.`);
    }
    const has = actual.some((a) => lower.includes(a.toLowerCase()));
    if (op === '=' || op === 'in') return has;
    if (op === '!=' || op === 'not in') return !has;
    return actual.some((a) => textMatches(a, values[0] ?? ''));
  };

  private searchJql(jql: string): FakeIssue[] {
    const pred = compileQuery(jql, this.jqlPredicate);
    const list = [...this.issues.values()].filter(pred);
    const order = jql.match(/ORDER BY\s+(\w+)\s*(ASC|DESC)?/i);
    if (order) {
      const [, field = '', dir = 'ASC'] = order;
      const sign = dir.toUpperCase() === 'DESC' ? -1 : 1;
      const keyOf = (i: FakeIssue): string | number =>
        field.toLowerCase() === 'priority' ? PRIORITY_ORDER.indexOf(i.priority ?? 'Medium') : field.toLowerCase() === 'key' ? Number(i.key.split('-')[1]) : field.toLowerCase() === 'created' ? i.created : i.updated;
      list.sort((a, b) => {
        const x = keyOf(a);
        const y = keyOf(b);
        return (x < y ? -1 : x > y ? 1 : Number(a.key.split('-')[1]) - Number(b.key.split('-')[1])) * sign;
      });
    }
    return list;
  }

  private jiraRoute(method: string, path: string, params: URLSearchParams, body: any): HttpResult {
    let m: RegExpMatchArray | null;
    const decode = (s: string) => decodeURIComponent(s);

    if (method === 'GET' && path === '/rest/api/3/serverInfo') return response(200, { baseUrl: this.baseUrl, deploymentType: 'Cloud' });
    if (method === 'GET' && path === '/rest/api/3/mypermissions') {
      const wanted = (params.get('permissions') ?? '').split(',').filter(Boolean);
      return response(200, { permissions: Object.fromEntries(wanted.map((k) => [k, { key: k, havePermission: this.admin }])) });
    }
    if (method === 'GET' && path === '/rest/api/3/myself') return response(200, { ...this.me, timeZone: 'UTC' });
    if (method === 'GET' && path === '/rest/servicedeskapi/servicedesk') return this.opts.jsm ? response(200, { values: [{ id: '1', projectKey: 'ITSM' }] }) : response(404, { errorMessage: 'Not found' });
    if (method === 'GET' && path === '/rest/api/3/issuetype') return response(200, this.issueTypes.map((t) => ({ id: t.id, name: t.name, subtask: t.subtask, hierarchyLevel: t.hierarchyLevel })));
    if (method === 'GET' && path === '/rest/api/3/issueLinkType') return response(200, { issueLinkTypes: Object.entries(LINK_TYPES).map(([name, v], i) => ({ id: String(10000 + i), name, ...v })) });

    if ((m = path.match(/^\/rest\/api\/3\/project\/([^/]+)$/)) && method === 'GET') {
      const key = decode(m[1]!);
      if (key !== this.project.key && key !== this.project.id) return response(404, { errorMessages: ['No project could be found'] });
      return response(200, { id: this.project.id, key: this.project.key, name: this.project.name, style: 'next-gen', projectTypeKey: this.project.projectTypeKey });
    }
    if ((m = path.match(/^\/rest\/api\/3\/project\/([^/]+)\/versions$/)) && method === 'GET') {
      return response(200, this.versions.map((v) => ({ ...v })));
    }
    if ((m = path.match(/^\/rest\/api\/3\/issue\/createmeta\/([^/]+)\/issuetypes$/)) && method === 'GET') {
      return response(200, { issueTypes: this.issueTypes.map((t) => ({ id: t.id, name: t.name, subtask: t.subtask, hierarchyLevel: t.hierarchyLevel })), total: this.issueTypes.length });
    }
    if (method === 'POST' && path === '/rest/api/3/version') {
      if (this.versions.some((v) => v.name === body.name)) return response(400, { errors: { name: 'A version with this name already exists in this project.' } });
      const v: FakeVersion = { id: this.nextId(), projectId: String(body.projectId), name: body.name, releaseDate: body.releaseDate, released: Boolean(body.released), description: body.description };
      this.versions.push(v);
      return response(201, { ...v, self: `${this.baseUrl}/rest/api/3/version/${v.id}` });
    }
    if ((m = path.match(/^\/rest\/api\/3\/version\/([^/]+)$/)) && method === 'DELETE') {
      const idx = this.versions.findIndex((v) => v.id === decode(m![1]!));
      if (idx < 0) return response(404, { errorMessages: ['Version not found'] });
      const [v] = this.versions.splice(idx, 1);
      for (const i of this.issues.values()) i.fixVersionIds = i.fixVersionIds.filter((id) => id !== v!.id);
      return response(204);
    }
    if (method === 'POST' && path === '/rest/api/3/search/jql') {
      const issues = this.searchJql(String(body?.jql ?? '')).slice(0, Number(body?.maxResults ?? 50));
      return response(200, { issues: issues.map((i) => this.issueJson(i, body?.fields)), isLast: true });
    }
    if (method === 'POST' && path === '/rest/api/3/issue') return this.createIssueRoute(body?.fields ?? {});
    if (method === 'POST' && path === '/rest/api/3/issueLink') {
      const from = body?.inwardIssue?.key;
      const to = body?.outwardIssue?.key;
      if (!this.issues.has(from) || !this.issues.has(to)) return response(404, { errorMessages: ['Issue does not exist or you do not have permission to see it.'] });
      if (!LINK_TYPES[body?.type?.name]) return response(404, { errorMessages: [`No issue link type with name '${body?.type?.name}' found.`] });
      // Jira's inverted naming: inwardIssue shows the OUTWARD phrase ("A blocks B").
      this.links.push({ id: this.nextId(), type: body.type.name, from, to });
      return response(201);
    }
    if ((m = path.match(/^\/rest\/api\/3\/issue\/([^/]+)\/remotelink$/))) {
      const key = this.resolveKey(decode(m[1]!));
      if (!key) return response(404, { errorMessages: ['Issue does not exist'] });
      const list = this.remoteLinks.get(key) ?? [];
      if (method === 'GET') return response(200, list);
      if (method === 'POST') {
        const existing = list.find((r) => body.globalId && r.globalId === body.globalId);
        if (existing) existing.object = body.object;
        else list.push({ id: Number(this.nextId()), globalId: body.globalId, object: body.object });
        this.remoteLinks.set(key, list);
        return response(existing ? 200 : 201, { id: existing?.id ?? list.at(-1)!.id });
      }
    }
    if ((m = path.match(/^\/rest\/api\/3\/issue\/([^/]+)\/comment$/)) && method === 'POST') {
      const key = this.resolveKey(decode(m[1]!));
      if (!key) return response(404, { errorMessages: ['Issue does not exist'] });
      const list = this.comments.get(key) ?? [];
      list.push({ id: this.nextId(), body: body.body, author: this.me, created: this.iso() });
      this.comments.set(key, list);
      return response(201, list.at(-1));
    }
    if ((m = path.match(/^\/rest\/api\/3\/issue\/([^/]+)$/))) {
      const key = this.resolveKey(decode(m[1]!));
      if (!key) return response(404, { errorMessages: ['Issue does not exist or you do not have permission to see it.'] });
      if (method === 'GET') return response(200, this.issueJson(this.issues.get(key)!, params.get('fields')?.split(',')));
      if (method === 'DELETE') {
        const children = [...this.issues.values()].filter((c) => c.parentKey === key);
        if (children.some((c) => this.typeOf(c).subtask) && params.get('deleteSubtasks') !== 'true') return response(400, { errorMessages: ['The issue has subtasks'] });
        for (const c of children) c.parentKey = undefined;
        this.issues.delete(key);
        for (let i = this.links.length - 1; i >= 0; i--) if (this.links[i]!.from === key || this.links[i]!.to === key) this.links.splice(i, 1);
        this.remoteLinks.delete(key);
        this.comments.delete(key);
        return response(204);
      }
    }
    return response(404, { errorMessages: [`Fake site: no Jira route for ${method} ${path}`] });
  }

  private resolveKey(keyOrId: string): string | undefined {
    if (this.issues.has(keyOrId)) return keyOrId;
    return [...this.issues.values()].find((i) => i.id === keyOrId)?.key;
  }

  private createIssueRoute(fields: any): HttpResult {
    const rejected = Object.keys(fields).filter((f) => this.opts.rejectCreateFields.includes(f));
    if (rejected.length) return response(400, { errorMessages: [], errors: Object.fromEntries(rejected.map((f) => [f, `Field '${f}' cannot be set. It is not on the appropriate screen, or unknown.`])) });
    if (!fields.summary) return response(400, { errors: { summary: 'You must specify a summary of the issue.' } });
    if (fields.project?.key !== this.project.key && fields.project?.id !== this.project.id) return response(400, { errors: { project: 'valid project is required' } });
    const type = this.issueTypes.find((t) => t.id === fields.issuetype?.id || t.name === fields.issuetype?.name);
    if (!type) return response(400, { errors: { issuetype: 'valid issue type is required' } });
    if (fields.priority && !PRIORITY_ORDER.includes(fields.priority.name)) return response(400, { errors: { priority: 'Specify a valid priority' } });
    if (fields.parent?.key && !this.issues.has(fields.parent.key)) return response(400, { errors: { parent: 'Parent issue not found' } });
    const assignee = fields.assignee?.accountId ? this.users.find((u) => u.accountId === fields.assignee.accountId) ?? { accountId: fields.assignee.accountId, displayName: 'Unknown user' } : undefined;
    const issue = this.addIssue({
      summary: fields.summary,
      type: type.name,
      description: fields.description,
      labels: fields.labels ?? [],
      components: (fields.components ?? []).map((c: any) => c.name),
      priority: fields.priority?.name ?? 'Medium',
      fixVersionIds: (fields.fixVersions ?? []).map((v: any) => String(v.id)),
      parentKey: fields.parent?.key,
      assignee,
    });
    return response(201, { id: issue.id, key: issue.key, self: `${this.baseUrl}/rest/api/3/issue/${issue.id}` });
  }

  /* ------------------------------------------------------------ Confluence */

  private pageJson(p: FakePage, withBody: boolean, withLabels: boolean): any {
    return {
      id: p.id,
      status: 'current',
      title: p.title,
      spaceId: p.spaceId,
      parentId: p.parentId,
      version: { number: p.version, createdAt: p.createdAt },
      body: withBody ? { storage: { value: p.storage, representation: 'storage' } } : undefined,
      labels: withLabels ? { results: p.labels.map((name, i) => ({ id: String(i), name, prefix: 'global' })) } : undefined,
      _links: { webui: `/spaces/${this.spaces.find((s) => s.id === p.spaceId)?.key ?? 'X'}/pages/${p.id}` },
    };
  }

  private cqlPredicate: Predicate<FakePage> = (field, op, values, page) => {
    const f = field.toLowerCase();
    const v = values[0] ?? '';
    let result: boolean;
    switch (f) {
      case 'type':
        result = values.some((x) => x.toLowerCase() === 'page');
        break;
      case 'label':
        result = values.some((x) => page.labels.includes(x.toLowerCase()));
        break;
      case 'title':
        result = op === '~' ? textMatches(page.title, v) : page.title === v;
        break;
      case 'text':
        result = textMatches(`${page.title} ${page.storage.replace(/<[^>]+>/g, ' ')} ${page.labels.join(' ')}`, v);
        break;
      case 'space':
        result = values.some((x) => this.spaces.find((s) => s.id === page.spaceId)?.key === x);
        break;
      case 'id':
        result = values.includes(page.id);
        break;
      default:
        throw new Error(`Could not parse cql: unknown field ${field}`);
    }
    return op === '!=' || op === 'not in' ? !result : result;
  };

  private confluenceRoute(method: string, path: string, params: URLSearchParams, body: any): HttpResult {
    let m: RegExpMatchArray | null;
    const decode = (s: string) => decodeURIComponent(s);

    if (method === 'GET' && path === '/wiki/rest/api/search') {
      const cql = params.get('cql') ?? '';
      const pred = compileQuery(cql, this.cqlPredicate);
      const limit = Number(params.get('limit') ?? 25);
      const hits = [...this.pages.values()].filter(pred).sort((a, b) => b.createdAt.localeCompare(a.createdAt) || Number(b.id) - Number(a.id)).slice(0, limit);
      return response(200, {
        results: hits.map((p) => ({ content: { id: p.id, type: 'page', title: p.title }, title: p.title, url: this.pageJson(p, false, false)._links.webui, lastModified: p.createdAt, excerpt: p.storage.replace(/<[^>]+>/g, ' ').slice(0, 120) })),
        size: hits.length,
      });
    }
    if (path === '/wiki/api/v2/spaces' && method === 'GET') {
      const keys = params.get('keys')?.split(',');
      const list = this.spaces.filter((s) => !keys || keys.includes(s.key)).slice(0, Number(params.get('limit') ?? 25));
      return response(200, { results: list.map((s) => ({ ...s, status: 'current' })) });
    }
    if (path === '/wiki/api/v2/spaces' && method === 'POST') {
      if (this.spaces.some((s) => s.key === body.key)) return response(400, { errors: [{ title: 'A space with this key already exists' }] });
      const s: FakeSpace = { id: this.nextId(), key: body.key, name: body.name, type: 'global' };
      this.spaces.push(s);
      return response(201, s);
    }
    if ((m = path.match(/^\/wiki\/api\/v2\/spaces\/([^/]+)$/)) && method === 'GET') {
      const s = this.spaces.find((x) => x.id === decode(m![1]!));
      return s ? response(200, s) : response(404, { errors: [{ title: 'Space not found' }] });
    }
    if (path === '/wiki/api/v2/pages' && method === 'GET') {
      const spaceId = params.get('space-id');
      const title = params.get('title');
      const list = [...this.pages.values()].filter((p) => (!spaceId || p.spaceId === spaceId) && (!title || p.title === title));
      return response(200, { results: list.slice(0, Number(params.get('limit') ?? 25)).map((p) => this.pageJson(p, false, false)) });
    }
    if (path === '/wiki/api/v2/pages' && method === 'POST') {
      if (!this.spaces.some((s) => s.id === String(body.spaceId))) return response(404, { errors: [{ title: 'Space not found' }] });
      if ([...this.pages.values()].some((p) => p.spaceId === String(body.spaceId) && p.title === body.title)) return response(400, { errors: [{ title: 'A page with this title already exists' }] });
      const page: FakePage = { id: this.nextId(), spaceId: String(body.spaceId), title: body.title, storage: this.toStorage(body.body), labels: [], version: 1, createdAt: this.iso(), parentId: body.parentId };
      this.pages.set(page.id, page);
      return response(200, this.pageJson(page, true, false));
    }
    if ((m = path.match(/^\/wiki\/api\/v2\/pages\/([^/]+)$/))) {
      const page = this.pages.get(decode(m[1]!));
      if (!page) return response(404, { errors: [{ status: 404, title: 'Not Found' }] });
      if (method === 'GET') return response(200, this.pageJson(page, params.get('body-format') === 'storage', params.get('include-labels') === 'true'));
      if (method === 'PUT') {
        if (Number(body?.version?.number) !== page.version + 1) return response(409, { errors: [{ title: `Version must be incremented (current ${page.version})` }] });
        page.title = body.title ?? page.title;
        page.storage = this.toStorage(body.body);
        page.version += 1;
        page.createdAt = this.iso();
        return response(200, this.pageJson(page, true, false));
      }
      if (method === 'DELETE') {
        this.pages.delete(page.id);
        return response(204);
      }
    }
    if ((m = path.match(/^\/wiki\/rest\/api\/content\/([^/]+)\/label$/)) && method === 'POST') {
      const page = this.pages.get(decode(m[1]!));
      if (!page) return response(404, { message: 'No content found' });
      for (const l of body as { name: string }[]) if (!page.labels.includes(l.name.toLowerCase())) page.labels.push(l.name.toLowerCase());
      page.labels.sort();
      return response(200, { results: page.labels.map((name) => ({ name, prefix: 'global' })) });
    }
    return response(404, { message: `Fake site: no Confluence route for ${method} ${path}` });
  }

  private toStorage(body: { representation?: string; value?: string } | undefined): string {
    if (!body?.value) return '';
    if (body.representation === 'storage') return body.value;
    const text = adfToText(JSON.parse(body.value));
    return text
      .split('\n')
      .filter((l) => l.trim())
      .map((l) => `<p>${l.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</p>`)
      .join('');
  }

  /* ------------------------------------------------------------ Teamwork Graph */

  private async graphQuery(query: string, variables: Record<string, unknown>, operationName: string): Promise<GraphResult> {
    this.graphLog.push({ operationName, variables, query });
    if (this.graphMode === 'throw') throw new Error('socket hang up');
    if (this.graphMode === 'hang') return new Promise<GraphResult>(() => undefined); // never settles
    if (this.graphMode === 'auth') return { status: 200, data: null, errors: [{ message: 'Insufficient scope: read:graph:jira', extensions: { code: 'FORBIDDEN' } }] };
    if (this.graphMode === 'not-enabled') return { status: 404, data: null };
    if (this.graphMode === 'rate-limit') return { status: 429, data: null };
    if (!/^[a-z0-9]+_[A-Za-z0-9]+$/.test(operationName)) return { status: 200, data: null, errors: [{ message: 'Operation name must be prefixed with the company name' }] };
    const rich = /\bname\b|\btitle\b|displayName/.test(query.replace(/operationName|query \w+/g, ''));
    if (this.graphMode === 'schema-drift' && rich) return { status: 200, data: null, errors: [{ message: "Validation error (FieldUndefined@[name]) : Field 'name' in type 'AtlassianGoal' is undefined", extensions: { classification: 'ValidationError' } }] };
    const tail = (v: unknown) => String(v ?? '').split('/').pop() ?? '';
    const edges = (nodes: any[]) => ({ edges: nodes.map((node) => ({ node })) });
    const strip = (n: Record<string, unknown>) => (rich ? n : { __typename: n.__typename, id: n.id });

    if (query.includes('jiraWorkItemGoals')) {
      const issue = [...this.issues.values()].find((i) => i.id === tail(variables.id));
      const goals = issue ? this.goals.get(issue.key) ?? [] : [];
      return { status: 200, data: { jiraWorkItemGoals: edges(goals.map((g) => strip({ __typename: 'AtlassianGoal', id: g.id, name: g.name, url: g.url }))) } };
    }
    if (query.includes('jiraWorkItemHierarchy')) {
      const issue = [...this.issues.values()].find((i) => i.id === tail(variables.id));
      const related = issue ? this.links.filter((l) => l.from === issue.key || l.to === issue.key).map((l) => this.issues.get(l.from === issue.key ? l.to : l.from)!).filter(Boolean) : [];
      if (issue?.parentKey && this.issues.has(issue.parentKey)) related.push(this.issues.get(issue.parentKey)!);
      return { status: 200, data: { jiraWorkItemHierarchy: edges(related.map((r) => strip({ __typename: 'JiraWorkItem', id: `ari:cloud:jira:${this.cloudId}:issue/${r.id}`, title: `${r.key} ${r.summary}` }))) } };
    }
    if (query.includes('atlassianUserInTeams')) {
      const teams = this.teams.get(tail(variables.userId)) ?? [];
      return { status: 200, data: { atlassianUserInTeams: edges(teams.map((t) => strip({ __typename: 'AtlassianTeam', id: t.id, displayName: t.displayName }))) } };
    }
    if (query.includes('confluencePageContributors')) {
      const people = this.contributors.get(tail(variables.id)) ?? [];
      return { status: 200, data: { confluencePageContributors: edges(people.map((p) => strip({ __typename: 'AtlassianUser', id: `ari:cloud:identity::user/${p.accountId}`, name: p.displayName }))) } };
    }
    return { status: 200, data: null, errors: [{ message: 'Cannot query field on type Query', extensions: { classification: 'ValidationError' } }] };
  }
}

/** Seed Teamwork Graph fixtures for the demo scenario after the seeder has created issues/pages. */
export function enrichDemoGraph(site: FakeAtlassianSite, keys: { target?: string }, adrPageIds: string[]): void {
  if (keys.target) site.goals.set(keys.target, [{ id: 'ari:cloud:townsquare::goal/7e1d', name: 'FY27 Payments reliability: 99.99% ledger availability', url: 'https://home.atlassian.com/goal/7e1d' }]);
  site.teams.set(site.me.accountId, [{ id: 'ari:cloud:identity::team/41f0', displayName: 'Payments Core' }]);
  for (const id of adrPageIds) site.contributors.set(id, [site.users[1]!, site.users[2]!]);
}
