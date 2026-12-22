---
name: preflight-risk-audit
description: Run a BlastRadius pre-flight risk audit on a Jira change before code is written or merged. Use when someone asks whether an issue is safe to ship, what could break, or wants to proceed despite blockers.
allowed-tools: check_ship_confidence get_blast_radius_graph request_risk_waiver
metadata:
  product: blastradius
  category: release-readiness
---

# Pre-flight risk audit

Use this skill whenever a user (or a coding agent acting for them) is about to implement, merge or release a Jira work item.

## Steps

1. Call `check_ship_confidence` with the issue key. If the user described the implementation approach, pass it as
   `plannedChange` and any files or modules as `filesTouched`; BlastRadius evaluates that text against Living ADRs and
   historical postmortems in addition to the Jira issue itself.
2. Report the decision first: `ALLOWED`, `WARNED` or `BLOCKED`, the 0-100 confidence score and the verdict reason.
3. List each blocker with its evidence id, title, citation and link. Quote ADR constraints verbatim.
4. If the user asks about impact, call `get_blast_radius_graph` and summarise downstream work items, owners, teams,
   goals and the critical risk paths (highest-severity chains from the change to incidents or conflicting ADRs).
5. If the user wants to ship anyway, explain the residual risk and offer `request_risk_waiver` with a clear
   justification of at least 20 characters and the specific evidence ids. State explicitly that the waiver stays
   PENDING until a human approves it in the BlastRadius panel in Jira; never claim it is approved.

## Output format

- Line 1: decision, score and verdict.
- "Blockers" section, then "Risks to mitigate", then "Recommended next step".
- Mention any degraded context sources (for example JSM or Teamwork Graph unavailable) so readers know the limits.
