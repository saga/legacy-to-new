---
name: legacy-modernization
description: Govern evidence-first modernization with deterministic repository analysis, human preflight, explicit track selection, and independently verifiable delivery.
metadata:
  kind: workflow
  version: 2
  steps:
    - id: workspace-init
      title: Initialize engagement workspace and decision records
      skill: workspace-bootstrap
      mode: deterministic
      checks:
        - id: context-created
          description: context.json records the engagement, source boundary, intent, workflow version, and artifact registry
        - id: tasks-created
          description: tasks.json contains the workflow task graph and required evidence checks
        - id: decision-records-created
          description: INTENT.md and PREFLIGHT.md are created with unanswered fields explicit
        - id: evidence-layout-created
          description: baseline, evidence, shards, equivalence, logs, and scratch directories are initialized
        - id: entities-created
          description: entities.json exists as an empty versioned graph
    - id: repository-discovery
      title: Read-only repository inventory
      skill: repository-discovery
      mode: deterministic
      dependsOn: [workspace-init]
      checks:
        - id: discovery-written
          description: discovery.json records bounded inventory, stack fingerprints, manifests, and exclusions
    - id: static-ast-analysis
      title: Static AST and dependency evidence (no LLM)
      skill: ast-analysis
      mode: deterministic
      dependsOn: [repository-discovery]
      checks:
        - id: ast-written
          description: ast.json records supported parsers, declarations, imports, calls, and diagnostics
        - id: parser-coverage-recorded
          description: unsupported extensions, parse errors, and coverage limits are explicit
    - id: entity-graph
      title: Deterministic entity and relation graph
      skill: entity-graph
      mode: deterministic
      dependsOn: [static-ast-analysis]
      checks:
        - id: entities-written
          description: entities.json contains AST-backed entities, typed relations, aliases, and provenance
    - id: preflight-review
      title: Human preflight and source-boundary approval
      skill: human-review
      mode: human
      dependsOn: [entity-graph]
      checks:
        - id: preflight-approved
          description: Human completed and approved PREFLIGHT.md including scope, environment, previous attempts, and off-limits boundaries
    - id: assessment
      title: Evidence-based modernization assessment
      skill: modernization-assessment
      mode: llm
      dependsOn: [preflight-review]
      checks:
        - id: assessment-written
          description: ASSESSMENT.md identifies facts, hypotheses, unknowns, risks, options, and a bounded pilot
    - id: assessment-review
      title: Human assessment and track recommendation review
      skill: human-review
      mode: human
      dependsOn: [assessment]
      checks:
        - id: assessment-approved
          description: Human approved the assessment, scope, and recommended modernization track
    - id: migration-planning
      title: Bounded modernization brief and migration plan
      skill: migration-planning
      mode: llm
      dependsOn: [assessment-review]
      checks:
        - id: plan-written
          description: MODERNIZATION_BRIEF.md defines work packages, gates, acceptance evidence, rollback, and owners
    - id: migration-plan-review
      title: Human approval of modernization plan
      skill: human-review
      mode: human
      dependsOn: [migration-planning]
      checks:
        - id: plan-approved
          description: Human approved the selected track, pilot, rollout boundaries, and verification plan
    - id: system-mapping
      title: Module topology and business-journey mapping
      skill: system-mapping
      mode: llm
      dependsOn: [migration-plan-review]
      enabled: false
      checks:
        - id: topology-written
          description: TOPOLOGY.json and DATA_OBJECTS.md have path-and-line provenance
    - id: business-rule-extraction
      title: Sharded business-rule extraction and independent challenge pass
      skill: business-rules-extraction
      mode: llm
      dependsOn: [system-mapping]
      enabled: false
      checks:
        - id: business-rules-written
          description: BUSINESS_RULES.md contains cited Given/When/Then rules and second-pass outcomes
    - id: business-rule-review
      title: Human review of recovered business rules
      skill: human-review
      mode: human
      dependsOn: [business-rule-extraction]
      enabled: false
      checks:
        - id: business-rules-approved
          description: Business owners confirmed, rejected, or marked rules unresolved
    - id: baseline-capture
      title: Reproducible legacy baseline capture
      skill: modernization-baseline
      mode: deterministic
      dependsOn: [migration-plan-review]
      enabled: false
      checks:
        - id: baseline-recorded
          description: BASELINE.md and raw build/test evidence are pinned to source revision and environment
    - id: version-delta-analysis
      title: Target-version breaking-change catalog (uplift track)
      skill: version-delta-analysis
      mode: llm
      dependsOn: [baseline-capture]
      enabled: false
      checks:
        - id: delta-catalog-written
          description: DELTA_CATALOG.md maps only actually used breaking changes to source call sites
    - id: transform-characterization
      title: Characterization tests before module transformation
      skill: transform-track
      mode: deterministic
      dependsOn: [baseline-capture]
      enabled: false
      checks:
        - id: characterization-recorded
          description: Legacy behaviour is pinned by characterization and equivalence fixtures before edits
    - id: reimagine-specification
      title: Specification mining and target architecture critique (reimagine track)
      skill: reimagine-track
      mode: llm
      dependsOn: [business-rule-review]
      enabled: false
      checks:
        - id: target-spec-approved
          description: AI_NATIVE_SPEC.md and REIMAGINED_ARCHITECTURE.md pass separate human checkpoints
    - id: security-hardening
      title: Secret quarantine, security assessment, and reviewed remediation
      skill: security-hardening
      mode: llm
      dependsOn: [preflight-review]
      enabled: false
      checks:
        - id: security-findings-reviewed
          description: SECURITY_FINDINGS.md and any patch are reviewed without exposing secrets
    - id: controlled-execution
      title: Isolated, allowlisted modernization execution
      skill: controlled-execution
      mode: deterministic
      dependsOn: [migration-plan-review]
      enabled: false
      checks:
        - id: execution-enabled
          description: Isolated executor, file/tool allowlists, credential isolation, audit, and rollback are implemented and tested
    - id: independent-verification
      title: Independent equivalence, canary, and proof-pack verification
      skill: independent-verification
      mode: llm
      dependsOn: [controlled-execution]
      enabled: false
      checks:
        - id: verification-complete
          description: VERIFICATION.md and VERIFICATION.json include clean reruns, canary, fresh cases, and reviewer verdicts
---

# Legacy Modernization Workflow

This Skill is the source of truth for the engagement lifecycle, stage order, dependencies, and gates. The CLI owns task state and artifact persistence. Capability Skills own the method used within a stage. Do not silently add an executable stage in code or infer that a disabled stage has run.

## Large-codebase policy

For multi-repository, monolithic, or very large legacy estates, follow docs/large-codebase-playbook.md. Do not send whole repositories to a provider or treat capped samples as complete coverage. Pin revisions, record scale and path boundaries, separate generated/vendor code with explicit accounting, and build deterministic evidence before semantic interpretation.

The assessment stage is a bounded scoping pass. It must state inventory, parser, graph, and excerpt coverage; list omitted/unsupported inputs; and restrict claims to evidence actually supplied. Full-system maps and migration roadmaps require reviewed shard manifests, bottom-up summaries, cross-shard code/data/job/interface relationships, business-owner-approved rules, and runtime evidence where static analysis cannot resolve coupling.

Partition by cohesive business capability, deployable unit, transaction/job family, or data ownership. Each shard needs stable IDs, source revision, include/exclude paths, owner, dependencies, evidence hashes, coverage, confidence, and reviewer. Merge shard summaries deterministically while preserving links to exact lower-level evidence. The presence of shard instructions does not enable a disabled runner.

For large estates, do not approve a complete migration roadmap while any relevant inventory/AST truncation, unsupported language, unresolved high-impact dependency, missing owner, or unreviewed critical business rule remains unexplained. Choose a bounded discovery pilot when evidence is incomplete. Modernize one validated pilot and then dependency-aware waves, with old/new same-input and side-effect comparisons, independent review, explicit tolerances, and rollback triggers.

## Non-negotiable operating principles

1. **Preserve the legacy source.** Treat the source tree as read-only during discovery and assessment. Work from a pinned revision and an isolated working copy for any later approved modifications. Never install dependencies, run package hooks, build, test, or execute binaries during read-only discovery.
2. **Deterministic first.** Use TypeScript/JavaScript and maintained libraries for inventories, hashes, manifests, AST parsing, import extraction, stable IDs, graph assembly, schema checks, task state, diffs, rendering, and mechanical codemods. Do not hand-write language parsers when a maintained grammar/parser package is available. Run static AST parsing before any LLM. Do not ask an LLM to regenerate facts a parser can establish.
3. **Evidence before interpretation.** A finding must link to source path and line range, command output, test, or external version reference. Separate fact, inference, hypothesis, unknown, and human decision. Missing evidence is not a pass.
4. **Make the boundary explicit.** Before model-assisted assessment, a human completes PREFLIGHT.md: whole repository or slice, included/excluded paths, build/test environment, custom tooling, earlier attempts, source revision, owner, and prohibited data/actions. Read-only local inventory can precede this checkpoint.
5. **Recover behaviour, not just structure.** Map module topology and user/business journeys. Extract rule cards with Given/When/Then and exact source citations; require an independent challenge pass and business-owner review.
6. **Choose a track deliberately.** The plan must compare: (a) uplift the same stack using source-mapped target-version deltas, (b) transform module-by-module using characterization tests and old/new equivalence, (c) reimagine from mined specifications and an approved target architecture, and (d) rehost/replace when only a portion of the system is in scope. Do not force an uplift when most of the implementation must be rewritten.
7. **Pilot before scale.** Pin the toolchain, baseline the old system, validate a dual-target/equivalence harness, migrate one representative unit, stop for human review, then scale only in dependency-aware batches.
8. **Prove the proof.** Verification is independent of implementation. Map accepted rules to executable tests; run clean test suites; perform a deliberate fault-injection canary in an isolated copy and demonstrate that a test fails; compare old/new outputs on shared and fresh inputs; publish a reproducible proof pack.
9. **Secure by default.** Quarantine secrets before scan/prompt/report. Never put secret values in artifacts. Prepare reviewable patches, but do not apply them automatically. Execution requires isolated worktrees/containers, tool and path allowlists, credential isolation, audit, cancellation, rollback, independent verification, and explicit human approval.
10. **Fail closed and show staleness.** A task is complete only when all required checks have evidence and dependencies are complete. A report generated from stale inputs is stale. Recompute results from current pinned revisions and show missing/stale artifacts in status.

## Core lifecycle currently supported by the CLI

- Workspace initialization creates the decision records, control state, evidence layout, and empty entity graph.
- Repository discovery, static AST parsing, and deterministic entity graph construction run locally before any LLM.
- A human completes and approves PREFLIGHT.md before semantic assessment.
- The assessment separates source-backed facts from hypotheses and proposes a modernization track and bounded pilot.
- A human approves the assessment before a migration plan is generated.
- A human approves the migration plan. This is a proposal checkpoint, not permission to change the source tree.

Only the stages explicitly enabled above are runnable. The extended mapping, rule extraction, baseline, track execution, security, and independent verification stages are documented as disabled until their deterministic runners, evidence contracts, and safety requirements exist. Never claim these disabled stages have executed.

## The engagement working folder

The per-target `.legacy-modernization/` directory is the control plane. `context.json` is its global manifest, `tasks.json` its sole task-state authority, and the evidence/artifact files are immutable inputs/outputs associated with a source revision. See `templates/working-folder/README.md` for the complete layout and contracts.

The analysis must never modify the original repository. Keep source copies, raw outputs, test outputs, reports, and patches separated. Keep the engagement directory local, owner-only, and excluded from version control.

## Completion semantics

A task is `done` only when every required check is `done`, every dependency task is `done`, and every completed check links to non-empty evidence. A generated report is not approval. A human review is a separate task and must be recorded by the CLI. Disabled tasks remain blocked and cannot be started by an LLM or a task file edit.
