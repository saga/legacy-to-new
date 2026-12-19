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

## COBOL, copybooks, CICS, DB2, and JCL

Treat COBOL as a data-and-transaction language, not merely a list of paragraphs. For each bounded program/copybook/job family, inspect and cross-reference:

- Program entry and control flow: `PROGRAM-ID`, `CALL` (literal and data-driven), `PERFORM`, `PERFORM THRU`, `GO TO`, `EVALUATE`, `IF/ELSE`, `SEARCH`, `SORT/MERGE`, and error/abend branches.
- Data contracts: `01`–`49` records, `66`/ `77` items, `88` condition names, `PIC/PICTURE`, `USAGE`, signed and packed-decimal fields, `REDEFINES`, `OCCURS DEPENDING ON`, `RENAMES`, `VALUE`, and `COPY ... REPLACING`. Preserve offsets, precision, sign, encoding, and overlapping layouts as explicit questions.
- Side effects and transaction semantics: `SELECT/ASSIGN`, `FD/SD`, `OPEN/READ/WRITE/REWRITE/DELETE/CLOSE`, embedded DB2 `EXEC SQL`, cursors, commit/rollback, CICS `LINK/XCTL/RETURN`, temporary storage / transient data queues, MQ, VSAM, file transfers, and restart/recovery markers.
- Batch orchestration: JCL `JOB`, `EXEC PGM/PROC`, `DD DSN`, `DISP`, symbolic parameters, PROC expansion, predecessor/successor conditions (`COND`, `IF/THEN/ELSE`), scheduler calendars, reruns, checkpoints, and restart semantics.

Produce rule candidates as hypotheses, not accepted business rules. A line containing `IF`, `EVALUATE`, `WHEN`, `MOVE`, `COMPUTE`, or `88` is only a clue: resolve the referenced fields and condition names through copybooks and data declarations, then follow the read/write and transaction boundary. Record exact program/copybook/JCL path and line, source revision, expanded-copybook context (when available), data representation, caller/job context, and an owner question.

The semantic graph's COBOL findings are deliberately shallow candidates. They do not expand COPY statements, resolve dynamic CALL targets, evaluate condition expressions, interpret packed-decimal/EBCDIC data, or prove a financial/operational rule. Use a maintained COBOL parser/compiler or mainframe analysis tool for full syntax and symbol resolution; use actual DB2/CICS/MQ/VSAM and scheduler metadata where approved. Do not infer that a file/table/job is absent because it was not found by literal-pattern extraction.

Before a rule can be marked accepted, write Given/When/Then positive, negative, boundary, retry, restart, and error cases; map it to tests or approved operational examples; obtain independent challenge and business-owner confirmation. Preserve rejected/unresolved interpretations and all conflicting record layouts.
