---
name: legacy-modernization
description: Orchestrate evidence-first modernization of a legacy application through deterministic discovery, AST analysis, entity graph construction, human review, and AI-assisted planning.
metadata:
  kind: workflow
  version: 1
  steps:
    - id: workspace-init
      title: Initialize working folder
      skill: workspace-bootstrap
      mode: deterministic
      checks:
        - id: context-created
          description: context.json exists and identifies the target repository
        - id: tasks-created
          description: tasks.json exists with the workflow task graph
        - id: entities-created
          description: entities.json exists with an empty versioned graph
    - id: repository-discovery
      title: Repository inventory
      skill: repository-discovery
      mode: deterministic
      dependsOn: [workspace-init]
      checks:
        - id: discovery-written
          description: discovery.json records the bounded repository inventory
    - id: static-ast-analysis
      title: Static AST analysis (no LLM)
      skill: ast-analysis
      mode: deterministic
      dependsOn: [repository-discovery]
      checks:
        - id: ast-written
          description: ast.json records supported parsers, declarations, imports, calls, and diagnostics
        - id: parser-coverage-recorded
          description: unsupported extensions and parser failures are explicit
    - id: entity-graph
      title: Deterministic entity and relation graph
      skill: entity-graph
      mode: deterministic
      dependsOn: [static-ast-analysis]
      checks:
        - id: entities-written
          description: entities.json contains AST-backed entities, typed relations, and provenance
    - id: assessment
      title: Semantic modernization assessment
      skill: modernization-assessment
      mode: llm
      dependsOn: [entity-graph]
      checks:
        - id: assessment-written
          description: assessment.md generated from bounded evidence and reviewed skill instructions
    - id: assessment-review
      title: Human review of assessment
      skill: human-review
      mode: human
      dependsOn: [assessment]
      checks:
        - id: assessment-approved
          description: Human owner explicitly approved assessment.md
    - id: migration-planning
      title: Migration planning
      skill: migration-planning
      mode: llm
      dependsOn: [assessment-review]
      checks:
        - id: plan-written
          description: migration-plan.md generated with task dependencies, gates, and rollback criteria
    - id: migration-plan-review
      title: Human review of migration plan
      skill: human-review
      mode: human
      dependsOn: [migration-planning]
      checks:
        - id: plan-approved
          description: Human owner explicitly approved migration-plan.md
    - id: controlled-execution
      title: Controlled code changes and verification
      skill: controlled-execution
      mode: deterministic
      dependsOn: [migration-plan-review]
      enabled: false
      checks:
        - id: execution-enabled
          description: Sandboxed executor and audited approvals have been implemented and enabled
---

# Legacy Modernization Workflow

Use this workflow as the authoritative stage order and progress model. The CLI is the deterministic orchestrator; skills provide stage instructions. Never skip a prerequisite or infer completion from an LLM response.

## Operating principles

1. Treat the working folder as the control plane. `context.json` is the global context and artifact registry; `tasks.json` is the task state machine; `entities.json` is the versioned knowledge graph.
2. Use ordinary TypeScript / Python code for file inventory, parsing, AST extraction, dependency resolution, hashes, graph construction, state transitions, schema checks, rule evaluation, and artifact persistence.
3. Run static AST parsing before any LLM assessment. AST parsing must be local, bounded, read-only, and must not execute application code or build scripts.
4. LLMs may interpret business semantics, ambiguous architecture, migration alternatives, and non-mechanical risk. They must cite paths / AST references and label hypotheses.
5. Prefer deterministic codemods for repetitive syntactic transformations. Do not ask an LLM to do work already expressible as a validated program transformation.
6. Keep provider-specific SDKs behind the provider-neutral AgentProvider contract. Do not make workflow state depend on provider session IDs.

## Stage gates

- Discovery must complete before AST analysis.
- AST analysis must complete before entity graph construction.
- The entity graph must exist before semantic assessment.
- A human must approve the assessment before migration planning.
- A human must approve the migration plan before execution.
- Controlled execution remains disabled until isolated workspaces, allowlisted tools, approval enforcement, independent verification, audit evidence, and rollback are implemented.

## Completion semantics

A task is `done` only when every required check is `done` and every dependency is `done`. A generated report is not the same as human approval. Evidence paths must be attached to completed checks. Failed or unavailable parsers are recorded in `ast.json`; never silently mark an unsupported language as parsed.
