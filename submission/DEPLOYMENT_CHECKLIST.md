# BlastRadius: Deployment Checklist

Everything below the "Authenticated" line needs your Atlassian account. Everything above it was verified locally on 2026-12-19 without a login.

---

## A. Local verification (done; re-run before every deploy)

```bash
cd blastradius-forge
npm ci                 # root (Forge backend + tooling). npm, not pnpm: Forge bundles from a flat node_modules
npm run ui:install     # static/app (Custom UI) has its own lockfile
npm run verify
```

`npm run verify` runs these steps in order:

| Step | Command | Last result |
|---|---|---|
| Typecheck (backend + UI, strict) | `npm run typecheck` | pass |
| ESLint (backend, tests, UI + react-hooks) | `npm run lint` | 0 problems |
| Manifest schema (@forge/manifest 13.11.0, the one bundled with @forge/cli 16.2.0) + actions ↔ TOOL_SPECS drift | `npm run lint:manifest` | VALID, 0 errors, 0 warnings · in sync |
| Unit + integration tests | `npm test` | 14 files, 132 tests passed |
| Custom UI production build | `npm run build:ui` | `static/app/dist` (~100 kB gzip JS) |
| Forge Node bundle (the CLI's own webpack + ts-loader config) + every manifest handler exported | `npm run check:bundle` | `index.cjs` ~450 kB · 12/12 handlers |
| MCP guardrail simulation | `npm run simulate:mcp -- --json` | 11/11 expectations |

> **Important:** `static/app/dist` must exist before `forge deploy`, because the manifest resource `main` points at it. `npm run deploy` runs `verify`, which includes the UI build, as a `predeploy` hook.

---

## B. Authenticated deployment (requires your Atlassian login)

### B1. Forge CLI login

```bash
npx forge login                 # email + API token from https://id.atlassian.com/manage-profile/security/api-tokens
npx forge whoami
npx forge lint                  # online lint (needs login); offline lint already passes
```

> The Forge CLI is a devDependency (`@forge/cli` 16.2.0), so use `npx forge …`, or install it globally with `npm i -g @forge/cli`.
> Note: during development `forge settings set usage-analytics false` was run once, which changed your local Forge CLI config. Re-enable it with `npx forge settings set usage-analytics true` if you want.

### B2. Register the app (replaces the placeholder app id)

```bash
npx forge register "BlastRadius"
```

- [ ] `manifest.yml` → `app.id` now holds your real ARI instead of `ari:cloud:ecosystem::app/00000000-…`.
- [ ] Run `npm run lint:manifest` again.

### B3. Deploy

```bash
npm run deploy                                   # = verify, then forge deploy --non-interactive -e development
# or for the judged build:
npm run verify && npx forge deploy --non-interactive -e production
```

- [ ] The deploy succeeded. Forge SQL is provisioned automatically from the `sql` module, and migrations run on install or upgrade (lifecycle trigger) and lazily on the first call.

### B4. Install on your test site (Jira + Confluence, same installation)

```bash
npx forge install --site <your-site>.atlassian.net --product jira -e production --non-interactive
npx forge install --site <your-site>.atlassian.net --product confluence -e production --non-interactive
```

- [ ] Both installs succeeded, and the Confluence install joins the same app installation (Jira required, Confluence optional through `app.compatibility`).
- [ ] If the CLI reports an existing install, run `npx forge install --upgrade …`.

### B5. Smoke test on the site

- [ ] Jira project → **Apps → BlastRadius Command Center** loads (light and dark).
- [ ] **Judge demo → Seed demo scenario** reaches **READY**. Read any "Adapted to this site" warnings.
- [ ] The three demo issues show **BLOCKED / SHIP WITH CAUTION / SAFE TO SHIP**.
- [ ] The issue panel renders on a demo issue; **Publish Go/No-Go brief** creates a Confluence page.
- [ ] Request, approve and revoke a waiver as a project admin.
- [ ] Edit ADR-014 to `Superseded` in Confluence → the blocked issue re-assesses (`npx forge logs -e production` shows `trigger.confluence.indexed`). Then revert it.
- [ ] Insert the **BlastRadius Live Readiness** macro on a page whose title contains a demo issue key.
- [ ] `npx forge logs -e production --since 15m` shows no unexpected errors.

### B6. Rovo agent

- [ ] Rovo is enabled for the site (**Atlassian Administration → Rovo**).
- [ ] In Rovo chat, **BlastRadius Release Officer** appears; ask: "Is ‹blocked issue› safe to ship?"
- [ ] The issue panel's **Ask Release Officer** button opens Rovo with the agent and a prefilled prompt.

### B7. Rovo MCP (external agents)

- [ ] A site or org admin enables external MCP access for the app: **Atlassian Administration → Apps → Sites → Connected apps → BlastRadius**. The Command Center shows this as the "one-time admin step".
- [ ] Connect Claude Code: `claude mcp add --transport http blastradius https://mcp.atlassian.com/forge/<appId>`. Use the UUID from `app.id`; the Command Center's **AI agents (MCP)** tab shows the exact command for your deployment.
- [ ] `check_ship_confidence` on the blocked issue returns **BLOCKED**; `request_risk_waiver` with `approve: true` returns **AGENT_CANNOT_APPROVE**.
- [ ] The audit trail in **AI agents (MCP)** lists the calls with the agent name.

### B8. Teamwork Graph connector (write)

- [ ] **Read:** the Blast radius graph shows Goal and Team nodes when Teamwork Graph is enabled on the site. Otherwise *Sources & history* shows Teamwork Graph as unavailable or skipped, which is expected on sites without it.
- [ ] **Write:** in the connector setup UI (the Rovo/Teamwork Graph connectors admin page, where Forge `graph:connector` modules appear as **BlastRadius Risk Insights**), add a connection. It needs no credentials; validation calls `twg-validate-connection`.
- [ ] Re-scan an issue, then search Rovo for `BlastRadius <issue key>`. The `atlassian:document` object should appear (indexing can take a few minutes).

### B9. Distribution: public installation link for judges

1. [developer.atlassian.com/console/myapps](https://developer.atlassian.com/console/myapps/) → **BlastRadius** → **Distribution**.
2. **Edit** → **Sharing**: enable it and fill in the vendor name, privacy policy and terms URLs (a simple GitHub Pages or README link is fine), and the support contact.
3. Save and copy the **Installation link** into `DEVPOST_SUBMISSION.md` and `JUDGE_TESTING_GUIDE.md`. It must point at the **production** environment.
4. [ ] Install through the link on a **second, clean site** (not your dev site) and repeat B5. This is exactly what judges will do.

### B10. Marketplace (only if claiming the Marketplace bonus)

- [ ] Create a Marketplace partner profile and submit the app (Forge, "Runs on Atlassian" if the console shows the badge as eligible).
- [ ] Paste the listing URL or review ticket number into the Devpost form. Without one, do not tick this bonus.

---

## C. Known schema nuances (read before deploying after 2027-01-05)

| Topic | Status | Action |
|---|---|---|
| **`app.rovo` metadata** | The Dec 2026 Forge docs say apps that declare `rovo:mcp` or `rovo:skill` **must define `app.rovo` starting 2027-01-05**. Both `@forge/manifest` 13.11.0 (latest) and 13.11.1-next.1 **reject** it ("app should NOT have additional property 'rovo'"), so it is not in `manifest.yml` today. | Deploy the judged build **before 2027-01-05**. Before any later redeploy, upgrade the CLI (`npm i -D @forge/cli@latest`) and, once the schema accepts it, add the block below under `app:`. Then run `npm run lint:manifest`. |
| Runtime | `nodejs24.x` on arm64 (supported by the bundled schema). The docs now recommend `nodejs26.x`. | Optional: switch to `nodejs26.x` once `npm run lint:manifest` accepts it. |
| Function keys | Must be ≤ 23 characters (schema). | Enforced by a test. |
| Trigger `filter.ignoreSelf` | Only valid on Jira triggers. | The Confluence handler skips BlastRadius's own `Go/No-Go Brief` pages in code to prevent loops. |
| `forge lint` | Needs a login. | Offline equivalent: `npm run lint:manifest`. |
| tsconfig `noEmit` | Forge's ts-loader fails with "TypeScript emitted no output" if `noEmit: true`. | `tsconfig.json` leaves emit on; `npm run typecheck` passes `--noEmit`. `npm run check:bundle` catches regressions. |

Paste-ready `app.rovo` block (field names from the Forge manifest reference; check them against the docs at the time):

```yaml
app:
  rovo:
    tag: blastradius
    description: Context-aware ship confidence and blast-radius analysis for Jira changes, for humans and AI coding agents.
    keywords:
      - release-readiness
      - change-risk
      - architecture-decisions
```

---

## D. Permission model (for the listing and for judges)

| Action | Who | How it is enforced |
|---|---|---|
| View assessments, graph, ADRs, audit | Any user who can see the issue or project | All reads run `asUser()` |
| Re-scan, request a waiver, publish a brief | Any user with access to the issue | `asUser()` writes (comment, page, remote link) |
| **Approve, reject or revoke a waiver** | **Jira project admin** of the waiver's project (human only) | Live `mypermissions` check (`ADMINISTER_PROJECTS` / `ADMINISTER`), uncached; agent actors are always refused |
| Freeze windows, policy rules, demo seed and cleanup | Jira project admin | Same live check |
| AI agents (Rovo / MCP) | Act as the calling user; can request, never approve | Tool input guard + actor channel guard + UI resolver guard |

## E. Rollback

- Redeploy the previous version: `npx forge deploy -e production` from the previous commit. Forge SQL migrations are additive (`CREATE TABLE IF NOT EXISTS`), so a rollback never loses data.
- Remove demo data from **Command Center → Judge demo → Clean up demo data**.
- Uninstall: `npx forge uninstall`. Forge SQL data is then removed under the Forge data-retention policy.
