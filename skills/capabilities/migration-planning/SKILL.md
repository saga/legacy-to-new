---
name: migration-planning
description: Convert an approved assessment into a track-specific, bounded modernization brief with evidence and verification gates.
metadata:
  kind: capability
---

# Migration Planning

Only run after a human has explicitly approved ASSESSMENT.md, including the scope and recommended modernization track.

## Required plan structure

1. **Decision summary:** chosen track (uplift, transform, reimagine, rehost/replace, or investigate), alternatives considered, why the selected path is proportionate, and what evidence could change the decision.
2. **Scope:** system boundary, in-scope/out-of-scope modules, data, integrations, non-goals, pinned legacy revision, and target versions/platform.
3. **Readiness:** PREFLIGHT answers, source completeness, build/test toolchain status, baseline status, and what has not been executed. Do not imply baseline exists if it has not been captured.
4. **Evidence model:** source-backed dependency DAG, topology/business-rule artifact availability, unresolved edges, assumptions, and evidence gaps.
5. **Work packages:** small module/package units with bounded paths/symbols, dependencies, prerequisites, owner, risk, expected change, and acceptance criteria. For large estates, derive these from reviewed shard boundaries and cross-shard dependencies; include stable shard IDs, source revision, path overlap/shared contracts, dependency wave, and downstream invalidation scope.
6. **Portfolio sequencing:** order work by business criticality, blast radius, data ownership, coupling, test maturity, operational windows, and business value using a human-approved rubric. Do not use LOC or complexity alone as a priority score. Separate discovery-only work from migration-ready packages; no complete roadmap may be approved while high-impact coverage gaps or dependencies are unresolved.
7. **Track-specific method:**
   - **Uplift:** pin the version/toolchain matrix; map only target-version deltas the source actually uses; create a dual-target harness; migrate one representative pilot; pause for approval; continue in dependency-aware batches.
   - **Transform:** write characterization tests before edits; use idiomatic target-language patterns; keep old/new implementations side by side; use identical-input equivalence comparisons and a reversible test-sensitivity canary.
   - **Reimagine:** mine an approved specification from reviewed rules/data/flows; draft an AI-native architecture; obtain an independent architecture critique and human approval before scaffolding.
   - **Rehost/replace:** bound the slice and external contracts; compare migration, replacement, and coexistence options; do not pretend source-level equivalence where the implementation is intentionally replaced.
8. **Verification:** map accepted P0/P1 rules and requirements to tests, define clean reruns, canary, fresh boundary cases, allowed differences, independent reviewer, and proof-pack contents.
9. **Security and operations:** secrets quarantine, threat boundaries, dependency remediation, data migration, observability, rollout, rollback, and production-readiness owners.
10. **Gates:** explicit human approvals before baseline commands, pilot, each dependency wave, rollout expansion, cutover, and any production-impacting action. Keep one representative pilot small enough for independent review; scale only after same-input parity and side-effect checks pass.

Prefer code / AST / codemods for mechanical transformations. Use LLMs only when interpretation or ambiguous design trade-offs are required. A plan is a proposal, not execution authorization. If topology, rule review, or baseline artifacts are unavailable, record that limitation and make them explicit prerequisites rather than inventing evidence.


## Isolated planning specialists

The application orchestrator may use three fresh-context roles: work-package sequencing, equivalence/verification design, and data/security/operations challenge. Each receives a bounded evidence subset. A separate synthesis request combines their memos; do not feed the full repository or shared transcript to every role. Route roles through `.legacy-modernization/agent-routing.json`. All plans remain proposals and require human approval.
