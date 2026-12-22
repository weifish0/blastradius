---
name: adr-conflict-check
description: Check a proposed design or implementation against the accepted Confluence architecture decision records (ADRs) that govern a service. Use for architecture questions and before choosing libraries, data flows or consistency models.
allowed-tools: get_active_adrs_for_scope check_ship_confidence
metadata:
  product: blastradius
  category: architecture-governance
---

# ADR conflict check

BlastRadius keeps a Living ADR registry: Confluence pages labelled `adr` (or titled ADR-nnn) are indexed, their
RFC-2119 statements (MUST, MUST NOT, SHOULD) are extracted, and superseded ADRs are ignored automatically.

## Steps

1. Call `get_active_adrs_for_scope` with the service, component or keywords (for example `payments-ledger settlement`).
   Add the Jira issue key when there is one so the issue's services are included.
2. Present each relevant ADR with its status, why it applies (linked from the issue, covers the service, or semantic
   similarity) and its constraints quoted exactly with the section name.
3. If the user describes a concrete approach, call `check_ship_confidence` with that text as `plannedChange` to get
   precise conflicts — BlastRadius detects concepts in tension (for example eventual consistency versus a mandated
   ACID ledger) even when the wording differs.
4. For every conflict, suggest a compliant alternative that the ADR itself allows (for example a transactional outbox
   instead of replacing the ledger transaction) or recommend superseding the ADR through the architecture owners.

Never paraphrase a MUST or MUST NOT constraint and never invent ADRs that the tools did not return.
