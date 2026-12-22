# BlastRadius

**Know what breaks before you ship.** Context-aware deployment and change confidence for humans and AI coding agents, built on Atlassian Forge.

Built for **Atlassian Codegeist 2026** (*Apps for Software Teams* · *Best App with Atlassian MCP*).

- **[Watch the Demo Video (YouTube)](https://youtu.be/EMS98wnaaSQ)**
- **[Install BlastRadius on your Atlassian Cloud site (Jira + Confluence)](https://developer.atlassian.com/console/install/4a4becdd-7c44-44e0-b186-3545b780574a?signature=AYABePrHk6a5aKiongLcKYGvsMwAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucBI0k24574Kp3jqScH%2FGtqjwAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDKmDKCmrCArlsF71OgIBEIA7F3wzTVwCuLYfVssWzLft9uAAk5ToyURE6QtOREPpAV676oSHWSvPJ4msmHnSHibNNCR%2BISjomPs4AngAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgEpvjj%2BR6w3Ul7lKHJxmCcrAAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQM4EBz%2BF5Ne27S1gsGAgEQgDvPoTqdEk1j1jc56ozQ%2BliDk5NvmE%2BIcAQkda3p8uNSCC6eDljSneJuY0KtsvjBfoGtOOzAV%2Fsx7Ih82wAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAd3%2BDC%2Fmx%2B%2BDffhl6AbYAYQAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAxVw3HODjwJ12gt6QgCARCAO4lKdd5IfE41MQoI%2BDSlb%2BRfAYhDAomPaX5SnMzYDTvbwcL0OKO8fR8UaJon7fDA6J%2BfwY1m86%2FF5sngAgAAAAAMAAAQAAAAAAAAAAAAAAAAALF0%2FOpfR29QCYpi6Gfjnj%2F%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADL7A%2BuuMt6XOHrRyVkSQQ05GRrw91K7rs6c0aGJ0vMfZeRyNKGPecWVLJFg4PNcbblzFvEJ1cKrT%2Bzkb%2FXlm6F6HpM%3D&product=jira&product=confluence)**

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
