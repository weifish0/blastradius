---
name: go-no-go-brief
description: Prepare a release go/no-go decision for a change or a whole fix version and publish the Confluence Go/No-Go brief. Use for release reviews, CAB meetings and launch readiness questions.
allowed-tools: get_release_readiness generate_release_brief check_ship_confidence
metadata:
  product: blastradius
  category: release-management
---

# Go/No-Go brief

## For a whole release

1. Call `get_release_readiness` with the project key and, if given, the fix version name.
2. Summarise: how many issues are blocked, need caution or are safe, and which issues have not been scanned yet.
3. For the riskiest items call `check_ship_confidence` to explain their blockers.

## For a single change

1. Call `generate_release_brief` with the issue key. BlastRadius re-assesses the change and creates or updates a
   Confluence page with the decision (GO, GO WITH CONDITIONS, NO-GO), pillar scores, blockers, waivers with their
   SHA-256 integrity hashes, the blast radius and AI agent pre-flight history, and links it back to the Jira issue.
2. Share the page link and restate the decision and top blockers in two or three lines.

Keep the tone factual. The brief supports a human decision; it does not replace the release manager's sign-off.
