# Working-folder template (schema v2)

The CLI creates this private control plane at `.legacy-modernization/` in the target repository. Runtime values such as UUIDs, absolute paths, timestamps, and task state are generated from the authoritative workflow Skill.

## Control and decision files

- `context.json`: single engagement manifest — source path/revision, read-only boundary, whole-system/slice scope, desired outcomes, selected modernization track, preflight/baseline status, current stage, and artifact registry.
- `tasks.json`: sole task-state authority — workflow Skill task graph, dependencies, execution mode, enabled/blocked state, required checks, timestamps, and evidence.
- `INTENT.md`: human-stated business problem, outcomes, track preference, constraints, non-goals, and owner.
- `PREFLIGHT.md`: human-completed scope, environment/toolchain, previous attempts, source revision, prohibited paths/actions, and approval record. LLM assessment is blocked until this is approved.
- `BASELINE.md`: baseline status and source/environment pin. Workspace initialization does not run a build or test.
- `agent-routing.json`: per-Skill and per-specialist model profiles, concurrency cap, and summary budget. Profile names are logical routing tiers; model IDs are provider-specific.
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
├── agent-routing.json
├── shards/
│   ├── manifest.json
│   ├── portfolio.json
│   └── <shard-id>/checkpoint.json + ast.json + entities.json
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
├── logs/                      # correlated JSONL traces; prompt/source payloads are omitted
├── cache/
└── scratch/
```

## State and provenance contract

A task is `done` only when every required check is done, each completed check has non-empty evidence, and dependencies are done. A human decision is a distinct task; writing a document or completing an LLM call is not approval. Every generated artifact should record source revision, tool/version, generation time, and evidence references. Mark dependent artifacts stale whenever their source revision or relevant inputs change.

Keep the working folder local, owner-only, and ignored by Git. Do not store credentials, raw secrets, production data, or source snapshots here. Original source remains read-only unless a separately approved isolated execution design explicitly authorizes a bounded copy.


## Model routing and context isolation

The generated config contains logical `strong`, `balanced`, and `economy` profiles. Configure each with an exact provider model ID:

```json
{
  "profiles": {
    "strong": { "provider": "copilot", "model": "<exact Opus / Astra / Neon ID>" },
    "balanced": { "provider": "copilot", "model": "<exact Sonnet / Sol ID>" },
    "economy": { "provider": "tencent", "model": "<exact Haiku / Luna ID>" }
  }
}
```

These are illustrative model families, not portable aliases. The selected adapter must support the exact ID. Agent-role routing wins over Skill routing; Skill routing wins over the default profile; CLI `--model` overrides all roles. Assessment runs four isolated specialists plus synthesis; planning runs three specialists plus synthesis. Every specialist receives a fresh, bounded request rather than shared conversation history.

Run logs are JSONL files at `logs/<run-id>.jsonl`. They record correlated run/trace/span IDs, model selection, input references/hashes, timing, output hashes, provider-reported usage, and redacted error stacks, but not raw prompts/source or secrets.
