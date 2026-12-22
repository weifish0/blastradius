# BlastRadius: Judge Testing Guide

**Time needed:** about 10 minutes. **No API keys, accounts or external services are required.**

BlastRadius includes a one-click **Judge Demo Mode**. It builds a realistic, cross-product payments scenario in your own site using real Jira and Confluence APIs, then removes it again with one click.

---

## 0. Requirements

| Need | Why |
|---|---|
| An Atlassian Cloud site with **Jira** (any Jira Software project, company- or team-managed) | Required |
| **Confluence** on the same site | Recommended: ADRs, postmortems, Go/No-Go briefs, macro. Without it, BlastRadius runs Jira-only and says so |
| **Project admin** on the Jira project you test in | Seeding demo data, approving waivers and editing freezes are admin-only actions |
| **Rovo** enabled on the site | Optional: Release Officer agent (step 6) |
| Admin enabling **external MCP access** for the app | Optional: Claude Code, Cursor or VS Code (step 7) |

> Tip: a free Jira + Confluence developer site from [go.atlassian.com/cloud-dev](https://go.atlassian.com/cloud-dev) works well.

---

## 1. Install

1. Open the installation link: **[Install BlastRadius (Jira + Confluence)](https://developer.atlassian.com/console/install/4a4becdd-7c44-44e0-b186-3545b780574a?signature=AYABePrHk6a5aKiongLcKYGvsMwAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucBI0k24574Kp3jqScH%2FGtqjwAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDKmDKCmrCArlsF71OgIBEIA7F3wzTVwCuLYfVssWzLft9uAAk5ToyURE6QtOREPpAV676oSHWSvPJ4msmHnSHibNNCR%2BISjomPs4AngAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgEpvjj%2BR6w3Ul7lKHJxmCcrAAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQM4EBz%2BF5Ne27S1gsGAgEQgDvPoTqdEk1j1jc56ozQ%2BliDk5NvmE%2BIcAQkda3p8uNSCC6eDljSneJuY0KtsvjBfoGtOOzAV%2Fsx7Ih82wAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAd3%2BDC%2Fmx%2B%2BDffhl6AbYAYQAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAxVw3HODjwJ12gt6QgCARCAO4lKdd5IfE41MQoI%2BDSlb%2BRfAYhDAomPaX5SnMzYDTvbwcL0OKO8fR8UaJon7fDA6J%2BfwY1m86%2FF5sngAgAAAAAMAAAQAAAAAAAAAAAAAAAAALF0%2FOpfR29QCYpi6Gfjnj%2F%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADL7A%2BuuMt6XOHrRyVkSQQ05GRrw91K7rs6c0aGJ0vMfZeRyNKGPecWVLJFg4PNcbblzFvEJ1cKrT%2Bzkb%2FXlm6F6HpM%3D&product=jira&product=confluence)**
2. Select your site and install for **Jira**. When asked, also install for **Confluence** (same app, same data).
3. Accept the scopes. Every read runs as *you*, so BlastRadius only sees what you can see.

## 2. Seed the demo scenario (about 1 minute)

1. In Jira, open any software project. In the left sidebar choose **Apps → BlastRadius Command Center**.
2. Open the **Judge demo** tab and click **Seed demo scenario**. The checklist shows each step running against the real APIs:
   - Confluence: **ADR-014** (accepted, forbids eventual consistency in the ledger), **ADR-009** (retry policy), **ADR-003** (superseded), a **retry-storm postmortem** and a **runbook**. These go in space `BRDEMO`, or in your first global space if creating one is not allowed.
   - Jira: 9 linked work items. They include a **SEV-1 incident** on `payments-ledger`, an upstream blocker, downstream epics and owners, and a **Payments 2.4** release.
   - BlastRadius: a hard **Year-End Payments Freeze** starting in 2 days, Living ADRs indexed, first assessments, and **three real AI-agent pre-flight calls** through the MCP tool path.
3. When it shows **READY**, click **Show blast radius**.

> Everything created is labelled `blastradius-demo` and listed under **Created artefacts**. If your site rejects an optional field, such as priority on a team-managed project, the seeder adapts and lists what it changed under "Adapted to this site".

## 3. Three verdicts on one release

Open each issue in Jira (the issue keys depend on your project):

| Issue | Expected verdict | Why |
|---|---|---|
| **Switch Payment Ledger to Async Eventual Consistency** | **BLOCKED** (~35/100) | Active SEV-1 on `payments-ledger` · conflicts with **ADR-014** (the MUST NOT sentence is quoted) · open upstream blocker |
| **Feature-flagged exponential backoff for settlement worker** | **SHIP WITH CAUTION** (~92/100) | Implements the postmortem's lesson (credited), but the release lands inside the year-end freeze |
| **Add merchant reference column to ledger CSV export** | **SAFE TO SHIP** (~99/100) | Additive, flagged, owned, no conflicts |

On the **BLOCKED** issue, open the **BlastRadius Pre-Flight** panel:

1. **Overview:** the confidence gauge and the 3 blockers. Each one has a citation and **Show in graph** / **Open** links, plus the five pillar scores and the risks to mitigate.
2. **Blast radius:** the interactive graph. Rings show hops from the change, and red edges are critical risk paths. Scroll to zoom, drag to pan, click a node for its evidence, filter by product or severity, or search. Goals, teams and contributors come from **Teamwork Graph**.
3. **Sources & history:** every source BlastRadius read, with its status (ok, degraded, unavailable), latency and the score trend.
4. Click **Publish Go/No-Go brief**. A Confluence page is created (or updated in place) and linked from the issue.

## 4. Human-in-the-loop waiver

1. On the BLOCKED issue click **Request waiver**, pick the blockers, set an expiry and write a justification of at least 20 characters. Leave **approve now** unchecked to see the two-step flow.
2. Open the **Waivers** tab. The request shows as **PENDING** with its SHA-256 hash and a valid hash chain.
3. Click **Approve** (you are a project admin). The panel re-scores: the waived blockers become non-blocking at half weight and the verdict changes.
4. **Revoke** puts the blockers back. A waiver also expires automatically.

> A non-admin user sees the waiver but cannot approve it, and an AI agent can never approve one (see step 7).

## 5. Living ADRs: edit Confluence, watch Jira change

1. In Confluence open **ADR-014: Strict Double-Entry ACID Ledger**.
2. Change the first line from `Status: Accepted` to `Status: Superseded by ADR-021` and publish.
3. Within a few seconds the Confluence trigger re-indexes the ADR and re-assesses every issue that cites it. Reload the BLOCKED issue: the ADR-014 blocker is gone and the score went up. **Living ADRs & freezes** in the Command Center shows the ADR as superseded.
4. Change it back to `Accepted` to restore the scenario.

## 6. Rovo agent (optional)

1. Open **Rovo chat**, choose **BlastRadius Release Officer**, and try:
   - `Is <BLOCKED issue key> safe to ship right now?`
   - `What breaks downstream if we ship it?`
   - `Which ADRs govern the payments-ledger service?`
   - `I need to ship it anyway.` The agent explains the risk and files a **pending** waiver, which you approve in Jira.
   - `Write a Go/No-Go brief for it in Confluence.`
2. Or click **Ask Release Officer** on the issue panel to open Rovo with a prefilled prompt.

## 7. MCP: guardrails for external coding agents (optional)

1. A site or org admin enables external MCP access for BlastRadius: **Atlassian Administration → Apps → Sites → Connected apps → BlastRadius**.
2. In the Command Center open **AI agents (MCP)** and copy the snippet for your client, for example Claude Code:
   ```bash
   claude mcp add --transport http blastradius https://mcp.atlassian.com/forge/4a4becdd-7c44-44e0-b186-3545b780574a
   ```
3. Ask the agent: *"Before implementing `<BLOCKED issue key>`, check ship confidence. I plan to make ledger writes async."* It receives **BLOCKED** with a `STOP` instruction and citations.
4. Ask it to approve its own waiver. The call fails with **`AGENT_CANNOT_APPROVE`**.
5. Back in **AI agents (MCP)**, the audit trail lists every call: agent, tool, decision, score and latency. The issue panel shows an **AI pre-flight** badge.

You can also use the **Try the MCP tools** console on the same tab. It runs the exact code path external agents hit, without any client setup.

## 8. Confluence macro (optional)

Create a Confluence page whose title contains an issue key, for example `Payments 2.4 release review: PAY-12`. Insert the **BlastRadius Live Readiness** macro and it binds automatically, showing the live score, verdict and top blockers. On other pages, type the key into the card.

## 9. Clean up

In **Command Center → Judge demo**, click **Clean up demo data**. This removes every Jira issue, Confluence page and release the demo created, and all demo-only BlastRadius records. Real data is never touched. If the seeder had to create the `BRDEMO` space, the space itself is left in place, empty, so nothing outside the demo pages is ever deleted. You can remove it in Confluence space settings.

---

## Verify locally without an Atlassian site

```bash
cd blastradius-forge
npm ci && npm run ui:install
npm run verify          # typecheck · lint · manifest schema · 132 tests · UI build · Forge bundle · MCP guardrail simulation
npm run simulate:mcp    # narrated AI-agent session against the real tool code (blocked → waiver refused → human approves → brief)
npm run preview         # http://localhost:5178: the real UI + real resolvers on an in-memory Atlassian site
```

The local preview is dev-only: it aliases `@forge/bridge` to a mock and is excluded from the Forge build.

## Troubleshooting

| Symptom | Fix |
|---|---|
| "Seed demo scenario" is disabled | You need project admin on this project, or a demo already exists in another project (clean it up there first) |
| "Adapted to this site" warnings | Expected on team-managed projects or sites without some issue types. The scenario still works |
| Incidents source shows **degraded** | JSM is not installed, so incidents are read from Jira issue types and labels. This is expected |
| Teamwork Graph shows **unavailable** | Teamwork Graph is not enabled on the site, or the change came from a background trigger (graph reads need a user). Click **Re-scan** |
| Rovo agent missing | Rovo must be enabled for the site, and agents can take a few minutes to appear after install |
