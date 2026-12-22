# BlastRadius

**Know what breaks before you ship.** Context-aware deployment and change confidence for humans and AI coding agents, built on Atlassian Forge.

Built for **Atlassian Codegeist 2026** (*Apps for Software Teams*).

## What it does

BlastRadius scores any Jira work item from **0 to 100** across five deterministic pillars and returns **Safe to ship**, **Ship with caution**, or **Blocked** — with exact citations for every deduction:

1. **Active incidents & freezes (25%)** — live SEV-1/2 incidents (JSM or Jira fallback) and change freeze windows.
2. **Living ADR compliance (25%)** — RFC-2119 MUST / MUST NOT / SHOULD rules parsed from accepted Confluence ADRs and org policies.
3. **Dependency blast radius (20%)** — multi-hop `blocks` graph with cycle detection, downstream owners, teams, and goals.
4. **Postmortem signals (15%)** — failure modes from past postmortems, crediting changes that implement lessons learned.
5. **Governance (15%)** — human-approved SHA-256 hash-chained waivers, AI pre-flight checks, and rollout readiness.

The same engine powers:
- **Jira Issue Panel** (*BlastRadius Pre-Flight*)
- **Jira Project Page** (*BlastRadius Command Center*) with one-click **Judge Demo Mode**
- **Confluence Macro** (*BlastRadius Live Readiness*)
- **Rovo Agent** (*BlastRadius Release Officer*) with 3 reusable skills and 6 actions
- **Rovo MCP Server** (`rovo:mcp`) for Claude Code, Cursor, VS Code, and other AI coding agents (`AGENT_CANNOT_APPROVE` guardrail enforced)
- **Teamwork Graph** read + write (`graph:connector`)

## Repository structure

- [`blastradius-forge/`](./blastradius-forge/) — Atlassian Forge app (backend, Custom UI, Rovo skills, tests, scripts)
- [`submission/JUDGE_TESTING_GUIDE.md`](./submission/JUDGE_TESTING_GUIDE.md) — step-by-step testing guide using one-click Judge Demo Mode
- [`submission/ARCHITECTURE.md`](./submission/ARCHITECTURE.md) — system architecture and design decisions
- [`submission/DEVPOST_SUBMISSION.md`](./submission/DEVPOST_SUBMISSION.md) — Codegeist 2026 submission overview
- [`PRIVACY.md`](./PRIVACY.md) — Privacy Policy
- [`TERMS.md`](./TERMS.md) — Terms of Service

## Quick local verification (no Atlassian login required)

```bash
cd blastradius-forge
npm ci && npm run ui:install
npm run verify
```

## License

MIT — see [`TERMS.md`](./TERMS.md).
