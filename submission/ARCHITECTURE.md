# BlastRadius: Architecture

BlastRadius is a single Forge app (Jira required, Confluence optional, one install, one Forge SQL database). It answers one question for both humans and AI coding agents:

> *Is this change safe to ship right now, and what will it break?*

It does this by collecting live context across Jira, Confluence, Jira Service Management and Teamwork Graph. A deterministic five-pillar engine scores the change, and the result is exposed through Jira, Confluence, Rovo and MCP surfaces that share one code path.

---

## 1. System overview

```mermaid
flowchart LR
  subgraph Surfaces["Surfaces (all call the same services)"]
    P[Jira issue panel<br/>BlastRadius Pre-Flight]
    CC[Jira project page<br/>Command Center · 5 tabs]
    M[Confluence macro<br/>Live Readiness card]
    RA[Rovo agent<br/>Release Officer + 3 skills]
    MCP[Rovo MCP server<br/>Claude Code · Cursor · VS Code]
  end

  subgraph Forge["Forge backend (nodejs24.x, arm64)"]
    R[ui-resolver<br/>21 resolver calls]
    A[6 rovo actions<br/>= 6 MCP tools]
    T[Triggers<br/>Jira · Confluence · lifecycle]
    S[Services<br/>assessment · waiver · ADR registry · brief · readiness · demo]
    D[Pure domain engine<br/>scoring · graph · ADR · postmortem · waiver crypto]
    C[Context collector<br/>parallel, time-boxed, degradable]
  end

  subgraph Atlassian["Atlassian context"]
    J[(Jira REST v3)]
    CF[(Confluence v1 CQL + v2 pages)]
    JSM[(JSM servicedesk API)]
    TWG[(Teamwork Graph<br/>GraphQL read)]
    TWGW[(Teamwork Graph<br/>graph:connector write)]
  end

  SQL[(Forge SQL<br/>12 tables)]

  P & CC & M --> R
  RA --> A
  MCP --> A
  R & A & T --> S
  S --> C --> J & CF & JSM & TWG
  S --> D
  S --> SQL
  S -->|setObjects atlassian:document| TWGW
  S -->|Go/No-Go brief page + remote link| CF
  S -->|waiver comment| J
```

**Design rules**

1. **One brain.** The panel, Command Center, macro, Rovo agent and every MCP client go through `assessmentService` and `mcpTools.runTool`. An agent cannot get a different answer from the one a human sees.
2. **Pure, deterministic core.** `src/domain/*` has no I/O. The same context always gives the same score, evidence order and SHA-256 fingerprint, and tests cover this.
3. **Adapters behind interfaces.** `Deps` injects `jira`, `confluence`, `graph`, `store`, `clock` and `twg`. Production wires the Forge APIs in `src/forge/runtime.ts`; tests and the local preview wire an in-memory Atlassian site (`dev/fakeSite.ts`). Production paths contain no mocks.
4. **Degrade, never crash.** Every source runs in parallel, time-boxed at 9 s, which leaves headroom inside Forge's 25 s limit. Each reports `ok`, `degraded`, `unavailable` or `skipped`, and a missing or hanging product is shown as such without blocking the verdict.

---

## 2. Assessment pipeline

```mermaid
sequenceDiagram
  autonumber
  participant U as Human / Agent
  participant S as assessmentService
  participant C as contextCollector
  participant J as Jira
  participant CF as Confluence
  participant G as Teamwork Graph
  participant E as Domain engine
  participant DB as Forge SQL

  U->>S: assess(PAY-2, plannedChange?)
  S->>C: collect(issue)
  par time-boxed sources
    C->>J: issue, links (BFS ≤3 hops), remote links, open incidents, versions
    C->>CF: linked pages + CQL (ADR / postmortem labels & titles)
    C->>J: JSM probe (cached 6h) → incidents or label fallback
    C->>G: goals · hierarchy · owner teams · ADR contributors
  end
  C-->>S: ChangeContext + per-source status
  S->>DB: freezes, ADR rules, registry, waivers (+ chain verify)
  S->>E: assess(context)
  E-->>S: score · verdict · evidence · pillars · graph · fingerprint
  S->>DB: issue_latest, assessment_history, assessment_refs
  S-->>G: publish atlassian:document (best effort)
  S-->>U: Assessment
```

### Five pillars (weights sum to 100%)

| Pillar | Weight | Evidence sources |
|---|---|---|
| Active incidents & freeze windows | 25% | Open incidents touching the change's services (JSM or Jira fallback), hard or soft freeze windows, a release date inside an upcoming freeze |
| Living ADR & policy compliance | 25% | RFC-2119 constraints (MUST / MUST NOT / SHOULD) parsed from accepted Confluence ADRs, plus org policy rules; superseded ADRs ignored |
| Dependency & downstream blast radius | 20% | Multi-hop `blocks` traversal, cycle detection, unresolved upstream blockers, downstream reach (capped) |
| Historical postmortem signals | 15% | Failure modes from postmortems matched against the change; remediations are credited, not penalised |
| Sign-off & governance readiness | 15% | Waiver validity and tamper checks, AI pre-flight usage, ownership and rollout signals |

**Verdicts.** `BLOCKED` when any unwaived blocking evidence exists or the score is below 50. `SHIP_WITH_CAUTION` when the score is below 80 or any high-severity risk is open. Otherwise `SAFE_TO_SHIP`. MCP clients receive these as `BLOCKED`, `WARNED` or `ALLOWED`.

### ADR detector (no LLM in the loop)

- `text.ts` splits page storage into sentences and classifies normative force. Negation scope is handled: *"MUST carry an idempotency key so a retried request can never post twice"* is a **MUST**, not a MUST NOT.
- `lexicon.ts` maps phrases to 21 architectural concepts (eventual consistency, unbounded retries, plaintext PII, big-bang release…). Each concept has strong and weak phrases and suppressors; for example "bounded retry budget" suppresses "unbounded retries".
- A conflict is a change that *proposes* a concept an accepted ADR *forbids*, or *violates* one it *requires*. The exact sentence and section are quoted as the citation.

---

## 3. Blast Radius Graph

`domain/graph.ts` builds a node and edge topology:

- **Node kinds:** change, issue, epic, incident, ADR, postmortem, freeze, release, person, team, goal, service.
- **Per node:** hop distance, worst unwaived severity, source product, deep link and evidence ids.
- **Critical paths:** root-anchored paths to every blocking or high-severity node.
- **Guarantees, covered by tests:** no duplicate nodes or edges, no self-loops, no orphans, shortest hop distance on cycles, order-independent output.

The UI draws it as an SVG radial layout (elliptical rings by hop distance), with zoom about the cursor, pan, a product and severity filter, search, a critical-paths toggle, keyboard-focusable nodes and a node drawer that shows evidence and the risk path.

---

## 4. Human-in-the-loop waivers (tamper-evident)

```mermaid
stateDiagram-v2
  [*] --> PENDING: request (human or agent)\nSHA-256 integrityHash + chainHash
  PENDING --> APPROVED: project admin (human, ui channel)
  PENDING --> REJECTED: project admin
  APPROVED --> REVOKED: project admin
  APPROVED --> EXPIRED: expiresAt passes (re-blocks)
  note right of PENDING
    Agents: approve=true → AGENT_CANNOT_APPROVE
    UI resolver: agent actor → refused
    Non-admin human → FORBIDDEN
  end note
```

- Every request or decision is appended to `waiver_ledger` with `chainHash = sha256(prev.chainHash ‖ canonical(entry))`. `verifyChain` runs on every assessment, and a tampered waiver becomes a **critical governance blocker**.
- An approved waiver halves the deduction of the evidence it covers and makes it non-blocking. When it expires, the change is blocked again.
- An agent waiver request posts a Jira comment so a human sees it in context.

---

## 5. Persistence (Forge SQL)

All statements are parameterised, one per call, and contain no inline literals. A static SQL contract test checks every query against the migrations.

| Table | Purpose |
|---|---|
| `issue_latest` | Latest assessment per issue (JSON + indexed columns for the board) |
| `assessment_history` | Score trend (sparklines) |
| `assessment_refs` | Confluence page → issues that cite it (ADR edits mark them stale and re-assess) |
| `freeze_windows` | Hard and soft change freezes by project and service |
| `adr_rules` | Built-in and custom org policy rules |
| `adr_registry` | Indexed ADRs and postmortems with parsed constraints |
| `waivers` / `waiver_ledger` | Waiver state + append-only hash chain |
| `mcp_audit` | Every tool call: agent, tool, target, decision, score, latency |
| `app_settings` | Probes (JSM), demo state, TWG connection |
| `demo_artifacts` | Everything Judge Demo Mode created (for one-click cleanup) |
| `briefs` | Issue → Confluence Go/No-Go page (update in place) |

Migrations run through `migrationRunner` on install and upgrade, and lazily on the first call.

---

## 6. Event flow

| Event | Handler | Effect |
|---|---|---|
| `avi:jira:updated:issue`, `created/deleted:issuelink` (`ignoreSelf`) | `onJiraEvent` | Re-assess the changed issue and both ends of a changed link, if BlastRadius already tracks them (keeps the board fresh, stays quiet on large sites) |
| `avi:confluence:created/updated:page` | `onConfluenceEvent` | Re-index the page if it is an ADR or postmortem, mark every citing issue stale, re-assess them. Skips BlastRadius's own `Go/No-Go Brief` pages (Confluence triggers have no `ignoreSelf`) |
| `avi:forge:installed/upgraded:app` | `onLifecycle` | Run migrations, seed built-in policy rules |
| `graph:connector` validate / connection change | `twgValidateConnection` / `twgOnConnectionChange` | Store the Teamwork Graph connection; later assessments are published as `atlassian:document` objects |

---

## 7. Security and permission model

- **Identity:** UI resolvers, Rovo actions and MCP tools run `asUser()`, so every answer is limited to what the calling Atlassian user can already see. Triggers run `asApp()` because no user is present, and they only refresh issues BlastRadius already tracks. Teamwork Graph reads are user-only, so trigger-driven refreshes record that source as unavailable and the next user-initiated scan fills it in.
- **Authorisation:** org-wide mutations require Jira project admin, checked live through `/rest/api/3/mypermissions` (`ADMINISTER_PROJECTS` or `ADMINISTER`). These are waiver decisions, freeze windows, policy rules, demo seed and demo cleanup. The check is deliberately uncached, because warm containers serve different users.
- **Agent guardrail:** three independent layers stop an agent approving its own waiver: the tool input, the actor channel check in `waiverService`, and the UI resolver.
- **Data:** structured logs carry ids only, with no PII. No external egress: the app has no `external.fetch` permissions, and all data stays in Atlassian (Forge SQL plus Teamwork Graph).
- **Supply chain:** UI bundle about 100 kB gzip. Production dependencies are `@forge/*` plus React and lucide-react.

---

## 8. Code map

```
blastradius-forge/
├─ manifest.yml                 # 19 modules + 12 functions, validated offline (npm run lint:manifest)
├─ src/
│  ├─ index.ts                  # Forge handlers (resolver, 6 actions, triggers, TWG)
│  ├─ forge/runtime.ts          # Production wiring: @forge/api, @forge/sql, @forge/teamwork-graph
│  ├─ domain/                   # Pure engine: scoring, graph, adr, postmortem, dependencies, waiver, text, lexicon, brief
│  ├─ adapters/                 # Jira, Confluence, Teamwork Graph (schema-drift tolerant)
│  ├─ persistence/              # SqlStore + MemoryStore behind one interface, migrations
│  └─ services/                 # assessment, context collector, MCP tools, waivers, ADR registry, living ADRs, brief, readiness, demo, permissions
├─ skills/                      # 3 Rovo skills (SKILL.md)
├─ static/app/                  # Custom UI (React 18 + Vite, ADS tokens, light/dark)
│  └─ preview/                  # DEV ONLY local harness (aliased in `vite --mode preview`, absent from dist)
├─ dev/                         # In-memory Atlassian site + harness (tests, preview, simulator)
├─ scripts/                     # validate-manifest, sync-manifest-actions, check-forge-bundle, simulate-mcp-agent
└─ test/                        # 14 files, 132 tests (unit + integration)
```
