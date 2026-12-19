---
name: modernization-assessment
description: Interpret static repository evidence and produce a reviewable legacy modernization assessment.
metadata:
  kind: capability
---

# Modernization Assessment

Only run after repository discovery, AST parsing, and deterministic entity graph construction have completed.

Use the provided file excerpts, `discovery.json`, `ast.json`, and `entities.json` as evidence. Keep facts separate from hypotheses.

Deliver:
1. Executive summary with confidence and evidence coverage.
2. Technology and module map with file-path references.
3. Important AST-derived declarations and dependency/call graph observations, including unresolved edges.
4. Build/test readiness and what has not been executed.
5. Modernization drivers and options (upgrade, framework migration, dependency remediation, refactor, architecture, platform, data).
6. Risks, unknown business rules, interfaces, data invariants, and owner questions.
7. A bounded pilot with measurable success and exit criteria.

Do not invent call relations, business entities, test results, or deployment topology. Label semantic guesses as hypotheses. Do not write code or claim source modifications.
