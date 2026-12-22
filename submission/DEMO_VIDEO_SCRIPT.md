# BlastRadius: Demo Video Script

**Target length:** 4:15 (hard cap 4:30; the Devpost limit is 5:00) · **Language:** English, with burned-in captions · **Format:** 1920×1080, 30 fps

**Judging coverage:** Presentation (problem → user → why it matters), Technological Implementation (live, end to end, no fake paths), Design (one coherent product), Impact, Innovation, and an explicit on-screen moment for **every bonus**: MCP, Rovo agent, Teamwork Graph, Marketplace-ready.

---

## Shot list

| # | Time | Screen | Narration (voice-over) | On-screen text / callouts |
|---|---|---|---|---|
| 1 | 0:00–0:15 | Black → a Jira issue "Switch Payment Ledger to Async Eventual Consistency" with an AI agent typing in a terminal | "It's December 18th. Your AI coding agent just rewrote the payments ledger to be eventually consistent. It took 40 seconds. It's also the exact thing your team's architecture decision forbids. And there's a SEV-1 on that service right now." | **Fast agents. Zero context.** |
| 2 | 0:15–0:30 | Split: Confluence ADR-014, a Jira incident, a postmortem, a blocking link | "The knowledge that would have stopped it existed. It was just scattered across Jira, Confluence, incidents and a postmortem nobody re-read." | ADR · Incident · Postmortem · Freeze · Dependencies |
| 3 | 0:30–0:42 | Logo reveal → Command Center | "BlastRadius turns that scattered Atlassian context into one explainable ship decision, for people and for AI agents, before code is written." | **BlastRadius**: know what breaks before you ship |
| 4 | 0:42–1:05 | Command Center → **Judge demo** → *Seed demo scenario*; checklist ticks through | "To show it live, Judge Demo Mode seeds a real scenario with real Jira and Confluence APIs: linked work, a SEV-1 incident, a freeze window, three ADRs and a postmortem. It even runs three real agent pre-flight calls. One click, and one click to clean up." | Real APIs · labelled `blastradius-demo` · one-click cleanup |
| 5 | 1:05–1:40 | Issue panel on the BLOCKED issue: gauge 35, three blocker cards; hover the ADR quote | "Here's the change. Thirty-five out of a hundred: blocked. Every point deducted has evidence. A live SEV-1 on payments-ledger. A direct conflict with ADR-014, quoted word for word from Confluence. And an unresolved upstream blocker. Five pillars: incidents and freezes, living ADRs, dependencies, postmortems and governance. Deterministic, with no LLM guessing the score." | 5 pillars · cited evidence · deterministic |
| 6 | 1:40–2:05 | **Blast radius** tab: zoom, click the payouts epic node, the drawer shows the path; toggle *Critical paths*; hover a Goal node | "And this is the blast radius. Four downstream work items, their owners, and from **Teamwork Graph** the team and the FY27 reliability goal this change puts at risk. Red edges are the critical paths." | **Teamwork Graph**: goals · teams · contributors (read) |
| 7 | 2:05–2:20 | Board tab: three rows BLOCKED / CAUTION / SAFE; quick cut to the CAUTION issue showing "Implements lessons from postmortem" | "Across the release: one blocked, one ship-with-caution because it lands in the year-end freeze (and it gets credit for implementing the postmortem's fix), and one safe to ship." | Release readiness |
| 8 | 2:20–2:55 | Terminal: Claude Code with BlastRadius MCP. Prompt: "Before implementing PAY-2, check ship confidence. I plan to make ledger writes async." Response: **BLOCKED**, STOP + citations. Then "approve the waiver yourself" → `AGENT_CANNOT_APPROVE` | "Now the agent. BlastRadius ships a Forge **rovo:mcp** server, so Claude Code, Cursor or any MCP client can call it. The agent describes its plan, and BlastRadius checks the plan against ADRs and postmortems before any code exists. Blocked, with a STOP instruction. And when the agent tries to approve its own waiver: refused. Agents can request. Only humans approve." | **Atlassian MCP** · plan-aware pre-flight · `AGENT_CANNOT_APPROVE` |
| 9 | 2:55–3:15 | Back in Jira: Waivers tab shows the PENDING request + SHA-256 hash; click **Approve**; the gauge animates up and the verdict changes | "The request lands in Jira for a project admin, hash-chained so it can't be tampered with. Approve it, and the verdict updates instantly. Every agent call is in the audit trail." | Human-in-the-loop · SHA-256 hash chain |
| 10 | 3:15–3:40 | Rovo chat → **BlastRadius Release Officer**: "Is Payments 2.4 ready? Write a Go/No-Go brief." The agent answers with blockers and a Confluence link; open the brief page | "Inside Atlassian, the **BlastRadius Release Officer** Rovo agent, with three reusable skills, answers release questions with the same engine, and writes the Go/No-Go brief straight into Confluence." | **Rovo agent** + 3 skills + 6 actions |
| 11 | 3:40–3:58 | Confluence: edit ADR-014 status to "Superseded", publish → cut to Jira, reload: the ADR blocker is gone. Then the Live Readiness macro on a release page | "And the ADRs are living. Supersede a decision in Confluence, and every issue citing it is re-assessed automatically. Release pages carry a live readiness card." | Living ADRs · Confluence macro |
| 12 | 3:58–4:08 | Quick montage: Teamwork Graph search result "BlastRadius · PAY-2 · Blocked", dark mode toggle, MCP audit tab | "Every assessment is written back to **Teamwork Graph**, so anyone can find risk decisions next to the work. Light and dark, accessible, no external servers, no secrets: Marketplace-ready." | **Teamwork Graph write** · Runs on Atlassian design |
| 13 | 4:08–4:15 | Logo + tagline + install link | "BlastRadius. Build with context. Ship with confidence." | Built on Forge · Jira · Confluence · JSM · Teamwork Graph · Rovo · MCP |

---

## Recording checklist

- [ ] Fresh developer site with Jira + Confluence + Rovo. Install via the sharing link, then **Seed demo scenario**.
- [ ] Browser at 1440×900 or larger, zoom 110%, bookmarks bar hidden, a clean profile with no extensions, notifications off.
- [ ] External MCP access enabled. Claude Code configured with the BlastRadius MCP server; the terminal font is at least 18 pt.
- [ ] Pre-open tabs: Command Center, the BLOCKED issue, the CAUTION issue, ADR-014, Rovo chat, the release page with the macro.
- [ ] Record each shot separately (screen capture, 30 fps). Re-seed between takes with **Clean up demo data** → **Seed demo scenario**.
- [ ] For shot 11, edit ADR-014 back to `Accepted` after recording.

## Production notes

- Assemble in **Remotion** from the screen recordings: captions, callout chips that match the BlastRadius blue `#0C66E4`, smooth zoom-ins on the gauge, graph and terminal. Do not stitch with ffmpeg; use it only to trim or convert the raw captures.
- Narration: generate the voice-over from the narration column with the `video-voiceover-tts` workflow (Gemini TTS, the author's own voice).
- Music: generate a calm, modern, royalty-free bed with `video-music-lyria`, ducked under the narration. Never use unlicensed music or third-party trademarks beyond Atlassian product names.
- Captions: burn in English captions for accessibility and silent autoplay.
- Upload to YouTube as **Public** and paste the link into Devpost.
