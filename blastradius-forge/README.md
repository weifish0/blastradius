# BlastRadius

**Context-aware deployment & change confidence for humans and AI coding agents, built on Atlassian Forge.**

BlastRadius scores any Jira work item from 0 to 100 across five pillars and returns **Safe to ship**, **Ship with caution** or **Blocked**. Every deduction comes with a cited source. The pillars are:

- active incidents & freezes;
- living Confluence ADRs;
- dependency blast radius;
- postmortem signals;
- governance.

The same engine powers a Jira issue panel, a Jira project-page Command Center, a Confluence macro, a Rovo agent with skills, and a **Rovo MCP server** for Claude Code, Cursor and VS Code. Agents can request risk waivers but never approve them.

| | |
|---|---|
| Submission write-up | [`../submission/DEVPOST_SUBMISSION.md`](../submission/DEVPOST_SUBMISSION.md) |
| Judge testing guide | [`../submission/JUDGE_TESTING_GUIDE.md`](../submission/JUDGE_TESTING_GUIDE.md) |
| Architecture | [`../submission/ARCHITECTURE.md`](../submission/ARCHITECTURE.md) |
| Deploy | [`../submission/DEPLOYMENT_CHECKLIST.md`](../submission/DEPLOYMENT_CHECKLIST.md) |
| Demo video script | [`../submission/DEMO_VIDEO_SCRIPT.md`](../submission/DEMO_VIDEO_SCRIPT.md) |

## Quick start (no Atlassian login needed)

```bash
npm ci && npm run ui:install
npm run verify        # typecheck · lint · manifest schema · tests · UI build · Forge bundle · MCP simulation
npm run preview       # http://localhost:5178: real UI + real resolvers on an in-memory Atlassian site
npm run simulate:mcp  # narrated AI-agent session against the real MCP tool code
```

Preview URL parameters:

- `module`: `panel`, `center` or `macro`
- `issue`: `PAY-2` and so on
- `tab`: `board`, `graph`, `adrs`, `mcp` or `demo`
- `theme`: `dark`
- `admin`: `false` to view as a non-admin

## Deploy

```bash
npx forge login
npx forge register "BlastRadius"
npm run deploy        # verify (incl. UI build) → forge deploy -e development
npx forge install --site <site>.atlassian.net --product jira
npx forge install --site <site>.atlassian.net --product confluence
```

See the deployment checklist for production, Rovo, MCP enablement, the Teamwork Graph connector, the sharing link, and the **`app.rovo` requirement from 2027-01-05**.

## Scripts

| Script | What it does |
|---|---|
| `typecheck` | Strict TypeScript for the backend, tooling and tests, plus the UI |
| `lint` | ESLint (typescript-eslint, react-hooks) |
| `lint:manifest` | Offline `@forge/manifest` validation, plus a check that `action` modules match `TOOL_SPECS` |
| `sync:actions` | Regenerate the manifest `action` block from `TOOL_SPECS` |
| `test` / `test:coverage` | Vitest unit + integration suites (in-memory Atlassian site) |
| `build:ui` | Build `static/app/dist` (required before deploy) |
| `check:bundle` | Reproduce the Forge CLI's webpack bundle offline and check every manifest handler is exported |
| `preview` | Local dev harness (dev only, not part of the Forge build) |
| `simulate:mcp` | MCP agent simulator (`--tools`, `--json`, `--agent <name>`) |
| `verify` | All of the above, the way CI would run them |

## Layout

```
src/domain        pure scoring engine (no I/O): scoring, graph, ADR parser, postmortem matcher, waiver crypto
src/adapters      Jira, Confluence, Teamwork Graph clients
src/services      assessment, context collector, MCP tools, waivers, living ADRs, briefs, readiness, demo, permissions
src/persistence   Forge SQL store + in-memory store, migrations
src/forge         production wiring (@forge/api, @forge/sql, @forge/teamwork-graph)
static/app        Custom UI (React + Vite, Atlassian Design tokens); preview/ is dev only
skills            Rovo skills (SKILL.md)
dev               in-memory Atlassian site + harness (tests, preview, simulator)
scripts           manifest validation/sync, Forge bundle check, MCP simulator
test              unit + integration tests
```

npm is used here instead of pnpm because Forge bundles from a flat `node_modules`.
