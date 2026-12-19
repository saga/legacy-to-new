---
name: business-rules-extraction
description: Extract testable business rules from legacy code and documentation with citations and independent second-pass checking.
metadata:
  kind: capability
---

# Business Rules Extraction

## Purpose

Recover the behaviour the system must preserve. Rules are discovered from source code, data definitions, configuration, tests, and operational documentation; they are not invented from class names or comments alone.

## Extraction method

1. Work from the topology and bounded source shards. Shards must include relevant callers, callees, data definitions, configuration, and tests so that a rule is not extracted out of context.
2. Identify externally observable decisions, invariants, validation rules, calculations, state transitions, permissions, ordering, retries, idempotency, time-zone/date boundaries, rounding, null/empty distinctions, and error behaviour.
3. Exclude implementation details that have no business effect. Mark inferred rules separately from directly implemented rules.
4. Write each rule as a stable card:
   - ID and plain-language name.
   - Given / When / Then, including negative and boundary cases.
   - Source evidence with exact `path:line-line` citations.
   - Triggering journey, affected data objects, and relevant modules.
   - Priority (P0/P1/P2), confidence, and whether tests currently cover it.
   - Ambiguities, counterexamples to seek, and an owner question.
5. A second independent pass must challenge each proposed rule against source evidence, callers, tests, and neighbouring rules. Record confirmed, rejected, duplicate, or unresolved results. The second pass must not merely paraphrase the first.
6. Merge shards by stable rule ID. Deduplicate semantically equivalent rules without discarding distinct boundary conditions. Preserve rejected and unresolved items for audit.
7. Render `BUSINESS_RULES.md` and `DATA_OBJECTS.md` from structured records, not by manually copying disconnected prose.

## Required evidence

A rule without a source citation is a hypothesis, not an accepted rule. Test names alone are not proof of implementation. If source and documentation conflict, record the conflict and ask the domain owner.

## Required output

- `BUSINESS_RULES.md`: Given/When/Then rule cards with citations and confidence.
- `DATA_OBJECTS.md`: the data concepts and relationships needed to interpret those rules.
- Structured shard/merge records under `shards/business-rules/`.

Do not modify source code or claim a rule is approved. Human owners review the cards in the separate rules-review stage.
