# Working-folder template (schema v2)

The CLI creates this private control plane at `.legacy-modernization/` in the target repository. Runtime values such as UUIDs, absolute paths, timestamps, and task state are generated from the authoritative workflow Skill.

## Control and decision files

- `context.json`: single engagement manifest — source path/revision, read-only boundary, whole-system/slice scope, desired outcomes, selected modernization track, preflight/baseline status, current stage, and artifact registry.
- `tasks.json`: sole task-state authority — workflow Skill task graph, dependencies, execution mode, enabled/blocked state, required checks, timestamps, and evidence.
- `INTENT.md`: human-stated business problem, outcomes, track preference, constraints, non-goals, and owner.
- `PREFLIGHT.md`: human-completed scope, environment/toolchain, previous attempts, source revision, prohibited paths/actions, and approval record. LLM assessment is blocked until this is approved.
- `BASELINE.md`: baseline status and source/environment pin. Workspace initialization does not run a build or test.
- `entities.json`: deterministic, provenance-preserving graph; initially empty.
- `discovery.json` / `ast.json`: local inventory and parser evidence, generated before any LLM call.
- `ASSESSMENT.md`: evidence-based assessment; generated after preflight approval.
- `MODERNIZATION_BRIEF.md`: track-specific plan; generated after assessment approval.

## Evidence/artifact files produced by later stages

`TOPOLOGY.json`, `TOPOLOGY.html`, `DATA_OBJECTS.md`, `BUSINESS_RULES.md`, `RULE_REVIEWS.json`, `DELTA_CATALOG.md`, `PLAYBOOK.md`, `VERIFICATION.md`, `VERIFICATION.json`, `SECURITY_FINDINGS.md`, `REPORT.html`, and `EVIDENCE_MANIFEST.json`. These are registered up front but are not fabricated at initialization. Optional/advanced steps remain blocked until their runners and safety gates are implemented.

## Directory layout

```text
.legacy-modernization/
├── context.json
├── tasks.json
├── INTENT.md
├── PREFLIGHT.md
├── BASELINE.md
├── discovery.json
├── ast.json
├── entities.json
├── ASSESSMENT.md
├── MODERNIZATION_BRIEF.md
├── baseline/                 # pinned baseline inputs, outputs, and manifests
├── evidence/
│   ├── inventory/
│   ├── ast/
│   ├── topology/
│   ├── rules/
│   ├── build/
│   ├── tests/
│   ├── verification/
│   └── security/
├── shards/business-rules/    # bounded extraction shards and merge records
├── equivalence/
│   ├── canary/               # isolated mutation-sensitivity checks
│   └── fresh/                # previously unused verification cases
├── logs/
├── cache/
└── scratch/
```

## State and provenance contract

A task is `done` only when every required check is done, each completed check has non-empty evidence, and dependencies are done. A human decision is a distinct task; writing a document or completing an LLM call is not approval. Every generated artifact should record source revision, tool/version, generation time, and evidence references. Mark dependent artifacts stale whenever their source revision or relevant inputs change.

Keep the working folder local, owner-only, and ignored by Git. Do not store credentials, raw secrets, production data, or source snapshots here. Original source remains read-only unless a separately approved isolated execution design explicitly authorizes a bounded copy.
