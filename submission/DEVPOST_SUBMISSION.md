# BlastRadius: Devpost Submission

> Copy and paste into the Devpost form. Fill in the `‹…›` placeholders after deploying (see `DEPLOYMENT_CHECKLIST.md`).

| Field | Value |
|---|---|
| **Project name** | BlastRadius |
| **Tagline** (≤ 200 chars) | Know what breaks before you ship. Context-aware change confidence for humans and AI coding agents, built on Jira, Confluence, JSM, Teamwork Graph, Rovo and MCP. |
| **Main track** | **Apps for Software Teams** (deployment awareness) |
| **Bonus prizes entered** | Best App with Atlassian MCP · Best Agents (Rovo) · Best Apps with Teamwork Graph Integration · Best Marketplace Published App *(only if a listing or review ticket exists, see the note below)* |
| **Installation link** | https://developer.atlassian.com/console/install/4a4becdd-7c44-44e0-b186-3545b780574a?signature=AYABePrHk6a5aKiongLcKYGvsMwAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucBI0k24574Kp3jqScH%2FGtqjwAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDKmDKCmrCArlsF71OgIBEIA7F3wzTVwCuLYfVssWzLft9uAAk5ToyURE6QtOREPpAV676oSHWSvPJ4msmHnSHibNNCR%2BISjomPs4AngAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgEpvjj%2BR6w3Ul7lKHJxmCcrAAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQM4EBz%2BF5Ne27S1gsGAgEQgDvPoTqdEk1j1jc56ozQ%2BliDk5NvmE%2BIcAQkda3p8uNSCC6eDljSneJuY0KtsvjBfoGtOOzAV%2Fsx7Ih82wAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAd3%2BDC%2Fmx%2B%2BDffhl6AbYAYQAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAxVw3HODjwJ12gt6QgCARCAO4lKdd5IfE41MQoI%2BDSlb%2BRfAYhDAomPaX5SnMzYDTvbwcL0OKO8fR8UaJon7fDA6J%2BfwY1m86%2FF5sngAgAAAAAMAAAQAAAAAAAAAAAAAAAAALF0%2FOpfR29QCYpi6Gfjnj%2F%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADL7A%2BuuMt6XOHrRyVkSQQ05GRrw91K7rs6c0aGJ0vMfZeRyNKGPecWVLJFg4PNcbblzFvEJ1cKrT%2Bzkb%2FXlm6F6HpM%3D&product=jira&product=confluence |
| **Demo video** | ‹YouTube URL, public, < 5:00› |
| **Source code** | https://github.com/weifish0/blastradius |
| **Built with** | atlassian-forge, forge-sql, rovo, rovo-mcp, teamwork-graph, jira, confluence, jira-service-management, custom-ui, react, typescript, vite, vitest |

> **Rules note:** a project can win at most **one** main-track prize plus **one** bonus prize. List every bonus that applies, and lead the video and description with the strongest one: **MCP**.

---

## Inspiration

Every engineering org has the same story. Someone ships a change during a freeze window, or on top of a live SEV-1, or in direct contradiction of an architecture decision written down two years ago in a Confluence page nobody re-read. The knowledge that would have stopped it existed. It was spread across a Jira incident, an ADR, a postmortem, a blocking link three hops away and a team's quarterly goal.

In 2026 the person shipping is more and more often an **AI coding agent**. Agents are fast, confident and have none of that tribal context. They will happily rewrite the payments ledger to be "eventually consistent" in 40 seconds, the exact thing the team's ADR-014 forbids.

We wanted one place that turns scattered Atlassian context into a single, explainable decision, **before code is written**, for people and for agents.

## What it does

BlastRadius scores any Jira work item from **0 to 100** across five pillars and returns a verdict: **Safe to ship**, **Ship with caution** or **Blocked**. Every point it deducts comes with evidence and an exact citation.

| Pillar | What it reads |
|---|---|
| **Active incidents & freezes (25%)** | Open SEV-1/2 incidents on the same services (JSM, or a Jira fallback), hard or soft change freezes, a release date inside an upcoming freeze |
| **Living ADR compliance (25%)** | MUST / MUST NOT / SHOULD rules parsed from accepted Confluence ADRs and org policy rules. Superseded ADRs are ignored. The ADR sentence is quoted verbatim. |
| **Dependency blast radius (20%)** | Multi-hop `blocks` traversal with cycle detection, unresolved upstream blockers, downstream epics and owners |
| **Postmortem signals (15%)** | Failure modes from past postmortems matched against the change. Changes that *implement* the lesson are credited, not penalised. |
| **Governance (15%)** | Human-approved waivers (SHA-256 hash-chained), AI pre-flight usage, ownership and rollout signals |

**Where it lives**

- **Jira issue panel ("BlastRadius Pre-Flight")**:
  - confidence gauge, verdict, blockers with citations;
  - an interactive **Blast Radius Graph**;
  - waivers, sources and history;
  - one-click **Go/No-Go brief** to Confluence;
  - **Ask Release Officer** (Rovo).
- **Jira project page ("Command Center")**, with five tabs:
  1. **Release readiness board** with batch scan.
  2. **Blast radius graph** explorer.
  3. **Living ADRs & freezes**: registry, freeze windows, org policy rules.
  4. **AI agents (MCP)**: connection snippets, live tool console, full agent audit trail.
  5. **Judge demo**: seeds a realistic scenario with real Jira and Confluence API calls, removable in one click.
- **Confluence macro ("Live Readiness")**: drop it on a release page and it binds to the issue in the page title.
- **Rovo agent ("BlastRadius Release Officer")** with three reusable skills and six actions.
- **Rovo MCP server**: the same six tools are exposed to Claude Code, Cursor, VS Code or any MCP client.
- **Teamwork Graph**: reads goals, teams, hierarchy and ADR contributors, and **writes** every assessment back as an `atlassian:document` so Rovo search finds risk decisions next to the work.

**The guardrail that matters:** an agent can *request* a risk waiver but can **never approve one**. Approval needs a human Jira project admin in the panel, and every request and decision is appended to a tamper-evident hash chain.

## How we built it

- **Forge, all-native:**
  - one app with Jira required and Confluence optional, sharing one **Forge SQL** database (12 tables, migrations through `migrationRunner`);
  - runtime `nodejs24.x` on arm64;
  - 19 modules: `jira:issuePanel`, `jira:projectPage`, `macro`, 3 `trigger`s, `sql`, 6 `action`s, `rovo:mcp`, `rovo:agent`, 3 `rovo:skill`s, `graph:connector`.
- **Pure, deterministic engine** (`src/domain`, no I/O):
  - the same context always gives the same score, evidence order and SHA-256 fingerprint;
  - no LLM sits in the scoring path, so verdicts are reproducible and auditable;
  - Rovo explains the verdict, and the engine decides it.
- **ADR detector:**
  - an RFC-2119 sentence classifier with negation scoping, plus a 21-concept architectural lexicon with strong and weak phrases and suppressors;
  - for example, *"MUST carry an idempotency key so a retried request can never post twice"* is correctly read as a requirement, and "bounded retry budget" does not trip "unbounded retries".
- **Context collector:**
  - parallel and time-boxed per source;
  - every source reports `ok`, `degraded`, `unavailable` or `skipped`;
  - without JSM, incidents come from Jira issue types and labels;
  - when the Teamwork Graph schema drifts, queries fall back to minimal selections; when it hangs, it times out and the verdict still ships.
- **Event-driven:**
  - editing an ADR in Confluence re-indexes it and re-assesses every issue that cites it;
  - Jira updates and link changes refresh tracked issues.
- **One brain, many surfaces:**
  - the panel, Command Center, macro, Rovo agent and MCP clients all call the same `runTool` and `assessIssue` code;
  - `manifest.yml` actions are generated from the TypeScript tool specs, and a test fails on any drift.
- **Custom UI:**
  - React 18 + Vite, Atlassian Design System tokens (`--ds-*`) with light and dark themes;
  - native Forge flags, `router.open`, `rovo.open`, and deep-linkable project-page tabs through `view.createHistory()`;
  - about 100 kB gzip.
- **Quality:**
  - 132 Vitest tests over an in-memory Atlassian site that implements every REST route we call, including real Jira link semantics, a JQL and CQL evaluator and fault injection;
  - ESLint and strict TypeScript;
  - offline manifest validation against `@forge/manifest`;
  - an **offline reproduction of the Forge webpack bundle** that checks every manifest handler is exported;
  - an MCP agent simulator CLI. All of this runs from `npm run verify`.

## Challenges we ran into

- **Negation is hard.** Early versions read "can never post twice" as a prohibition and blocked the very change that implemented the ADR. We rewrote normative classification to scope negation to the modal verb and added weak and suppressed lexicon phrases.
- **Postmortems should reward, not punish.** A change that adds exponential backoff *because of* a retry-storm postmortem was being flagged as risky. We now detect remediation and credit it.
- **Agents and humans share a UI and an API.** Making "agents can never approve" hold at every entry point took three independent checks (tool input, actor channel, UI resolver), plus a live project-admin permission check that is deliberately uncached, since Forge containers are reused across users.
- **Teamwork Graph is new and evolving.** Our queries carry `blastradius_` operation names, fall back to minimal selection sets when fields change, and degrade cleanly on auth, rate-limit, not-enabled and timeout errors.

## Accomplishments we're proud of

- A verdict that a release manager and a coding agent both trust, because it shows its work: every deduction has a source, a quote and a link.
- **Judge Demo Mode** builds a complete, believable cross-product scenario on a fresh site in one click. It creates 9 linked work items, an active SEV-1, a release, a hard freeze, three ADRs (one superseded), a postmortem and a runbook, and runs three real agent pre-flight calls. It removes everything afterwards without touching real data.
- `npm run verify` checks type safety, lint, manifest schema, 132 tests, the UI build, the Forge bundle and the MCP guardrail simulation in about 10 seconds, with no Atlassian login.

## What we learned

- Context beats intelligence. The most useful thing for an AI agent is not a smarter model but the *org's* constraints, delivered at the moment of decision.
- Deterministic scoring plus LLM explanation is a much better trust model than an LLM verdict.
- Forge's `rovo:mcp` makes it possible to give external agents org-aware guardrails without a single extra server, credential or egress permission.

## What's next for BlastRadius

- Bitbucket and GitHub PR checks: post the verdict as a required status check.
- Compass component ownership as a first-class graph source.
- Learning weights per org from postmortem outcomes, with every weight change versioned and auditable.
- Marketplace listing (see readiness below).

---

## Bonus write-ups

### Best App with Atlassian MCP (`rovo:mcp`)

BlastRadius ships a Forge **`rovo:mcp`** server (`blastradius-mcp`) exposing six tools backed by Forge `action` modules:

| Tool | Kind | Purpose |
|---|---|---|
| `check_ship_confidence` | read | Pre-flight before coding: 0–100, ALLOWED/WARNED/BLOCKED, cited blockers. It also evaluates the agent's **planned approach** (`plannedChange`, `filesTouched`) against ADRs and postmortems, so it catches the risk before code exists. |
| `get_active_adrs_for_scope` | read | Accepted ADR constraints (MUST/MUST NOT) for a service or keyword scope, with exact quotes |
| `get_blast_radius_graph` | read | Bounded downstream impact graph and critical risk paths |
| `request_risk_waiver` | write | Files a **PENDING** waiver with a SHA-256 hash. `approve: true` from an agent returns `AGENT_CANNOT_APPROVE`. |
| `generate_release_brief` | write | Creates or updates a Go/No-Go page in Confluence and links it from Jira |
| `get_release_readiness` | read | Project and release roll-up |

- Agents connect with `claude mcp add --transport http blastradius https://mcp.atlassian.com/forge/4a4becdd-7c44-44e0-b186-3545b780574a`. The Command Center's **AI agents** tab also has ready-made snippets for Cursor and VS Code and a suggested `AGENTS.md` / `CLAUDE.md` instruction.
- Every call is audited: agent, tool, target, decision, score and latency. The audit is visible in the Command Center, and a "pre-flight checked" badge appears on the issue panel. Calling BlastRadius before coding improves the governance pillar, which gives agents a reason to do the right thing.
- `npm run simulate:mcp` replays a full agent session against the real tool code: blocked, waiver refused, waiver requested, human approves, unblocked, brief published.

### Best Agents: Rovo (`rovo:agent`, `rovo:skill`, `rovo:action`)

- **`rovo:agent` "BlastRadius Release Officer":**
  - a release-readiness reviewer with a strict evidence-only prompt and five conversation starters;
  - it leads with the decision, quotes ADR rules verbatim and never approves waivers.
- **Three reusable `rovo:skill`s:**
  - `preflight-risk-audit`, `adr-conflict-check` and `go-no-go-brief`;
  - each skill's `SKILL.md` frontmatter, allowed tools and tool dependencies are validated by tests.
- **Six `rovo:action`s** shared with MCP, so Rovo and external agents get identical answers.
- **In-product entry:** the issue panel's **Ask Release Officer** button opens Rovo chat with the agent and a prefilled prompt about the current issue (`rovo.open`).

### Best Apps with Teamwork Graph Integration (read + write)

- **Read:**
  - `requestTeamworkGraph` (as user) pulls a work item's **goals**, **hierarchy** (including related work REST links did not reveal), the assignee's **teams** and Confluence ADR **contributors**;
  - these become Goal, Team and Person nodes in the Blast Radius Graph and feed downstream-impact scoring;
  - queries tolerate schema drift and degrade cleanly.
- **Write:**
  - a `graph:connector` ("BlastRadius Risk Insights") publishes every assessment as an **`atlassian:document`** through `@forge/teamwork-graph` `setObjects`;
  - each document carries the score, verdict, blockers and a link back to the issue, so Rovo search and other agents can find "which changes are blocked by ADR-014?" across the org.

### Marketplace readiness

Only claim this bonus once a listing URL or review ticket exists. The app is built to list:

- Single install (Jira, plus Confluence optional).
- No external egress and no secrets. All data stays on Atlassian (Forge SQL and Teamwork Graph). It is designed to meet the **Runs on Atlassian** criteria; confirm the badge in the Developer Console after deploying.
- Least-privilege `asUser` reads. Admin-only org mutations are permission-checked live.
- Light and dark themes with ADS tokens, empty, loading and error states everywhere, keyboard-accessible controls, and an in-product demo with one-click cleanup.
- Privacy: structured logs carry ids only. Demo data is labelled `blastradius-demo` and tracked for removal.
