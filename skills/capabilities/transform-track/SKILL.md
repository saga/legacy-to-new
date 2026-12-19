---
name: transform-track
description: Transform a legacy module into an idiomatic target implementation while preserving characterized behaviour.
metadata:
  kind: capability
---

# Transform Track

1. Select one bounded module and map its incoming/outgoing contracts, data objects, and accepted business rules.
2. Before changing code, create characterization tests from observed legacy behaviour, including errors, null/empty cases, rounding, ordering, time boundaries, and side effects.
3. Run the tests on the unchanged legacy module and prove the tests can detect a deliberate fault using a reversible canary in an isolated copy.
4. Write a module plan and obtain human approval. Use AST codemods and deterministic scripts for mechanical edits; use an LLM only for semantic redesign where interpretation is required.
5. Preserve a side-by-side implementation and an equivalence harness. Run the old and new module on identical controlled inputs and compare outputs with domain-approved tolerances.
6. Record every intentional difference and its human owner/approval. Review target architecture independently after each pilot module.
7. Scale to the next dependency-ready module only after the pilot passes acceptance and rollback checks.

Required output: module-scoped transformation notes, characterization fixtures/tests, equivalence evidence, and reviewable diffs. Never modify the source tree or execute a migration without the disabled controlled-execution gate being explicitly implemented and approved.
