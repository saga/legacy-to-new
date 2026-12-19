# Agent Orchestration, Model Routing, Tracing, and Shards

## Design boundary

This repository uses task-specific orchestration at the application layer. It does not introduce a generic multi-agent framework or shared transcript manager. This follows the common-agent-lib research: reuse stable trace, cache and context contracts while retaining workflow/task ownership in the host application.

## Isolated specialist execution

Assessment runs four independent requests: architecture/module boundaries; dependencies/data flows; business rules/data boundaries; risk challenge. A fifth request synthesizes only their bounded memos and deterministic coverage facts.

Planning runs three independent requests: package sequencing; equivalence/verification design; data/security/operations challenge. A fourth request synthesizes their memos into the reviewable plan.

Each specialist receives a purpose-specific instruction, a bounded evidence pack (currently capped at 24,000 serialized characters), and a fresh provider request with no shared chat history. Each memo is capped at the configured summary budget (default 6,000 characters). Parallel calls are capped at three by default (allowed 1–8). Synthesis treats memos as untrusted analysis, resolves contradictions where evidence permits, and preserves unknowns. It cannot approve or change workflow task state.

## Model routing

The engagement file `.legacy-modernization/agent-routing.json` is created by `init`. Example:

```json
{
  "schemaVersion": 1,
  "defaultProfile": "balanced",
  "profiles": {
    "strong": { "provider": "copilot", "model": "<exact Opus / Astra / Neon ID supported by adapter>" },
    "balanced": { "provider": "copilot", "model": "<exact Sonnet / Sol ID supported by adapter>" },
    "economy": { "provider": "tencent", "model": "<exact Haiku / Luna ID supported by adapter>" }
  },
  "skills": { "modernization-assessment": "strong", "migration-planning": "strong" },
  "agents": {
    "assessment.risks": "economy",
    "assessment.synthesis": "strong",
    "planning.sequence": "balanced",
    "planning.verification": "strong"
  },
  "maxParallelAgents": 3,
  "maxSummaryChars": 6000
}
```

The labels are logical capability/cost tiers, not portable aliases. The configured model string is passed unchanged to the selected adapter; the adapter/account must support that exact ID. There is no implicit mapping between Opus / Neon / Astra / Sonnet / Sol / Luna / Haiku names and provider-specific IDs. A profile may omit provider/model and inherit the run's defaults.

Resolution order: CLI `--model` override (all roles) → exact agent-role route → Skill route → default profile. Profile provider/model values override environment/CLI provider defaults. If a profile switches providers without a model, the selected provider's own default model is used rather than reusing the other provider's model string.

## Logging and troubleshooting

Every discovery/shard/assessment/planning run writes owner-only JSONL at `.legacy-modernization/logs/<run-id>.jsonl`. Events contain schema/event IDs, UTC timestamps, monotonic sequence, severity/name, run/trace/correlation IDs, command/workflow version, Node/platform, stage, specialist purpose, parent span IDs, provider/model/profile, timeout/duration/attempt, prompt and system-prompt hashes/byte counts, input artifact references, output hash/size/truncation, provider-reported usage when available, and redacted structured errors/stack traces.

Raw prompt text, full model responses, source excerpts, tokens, secrets, and connection strings are not persisted. Missing provider usage remains unavailable; token use and costs are not estimated from text. Logs are operational diagnostics, not business audit or approval evidence.

For a failure: find `run.failed`; correlate by traceId; inspect stage/purpose/model/timeout/error stack; compare input artifact references and hashes; then inspect shard manifest/checkpoint/output hashes. Use `--force` only after preserving the trace and checkpoint data.

## Shard engine

The planner filters source extensions supported by Tree-sitter, groups by the deepest directory containing a recognised package/build manifest, and falls back to the top-level source directory (or `_root`). Oversized groups are recursively split by SHA-256 path-prefix. Stable IDs combine normalized module, module hash and prefix; no LOC balancing is used.

Each shard input hash covers sorted relative paths plus exact file bytes. Its checkpoint includes shard ID, input hash, parser fingerprint, AST/graph output hashes, timestamp and counters. Reuse requires matching checkpoint schema/identity, input/parser fingerprints, both output hashes, and basic AST/graph structure validation. Otherwise it is recomputed. Writes use owner-only atomic replacement.

The merge path-sorts AST files and rebuilds the full entity graph against the full observed inventory, allowing relative imports to resolve across shard boundaries. Portfolio records input coverage/truncation, parse failures, unsupported extensions, cache hits/rebuilds, graph stats, cross-shard imports and prior shard IDs no longer active. Historical shard directories are retained; the manifest defines the current active shard set.

Commands:

```bash
npm run shard -- /path/to/repo
npm run shard -- /path/to/repo --max-files 100000 --max-depth 24 --shard-size 500 --concurrency 4
npm run shard -- /path/to/repo --force
```

Bounds: max-files 1–1,000,000; max-depth 1–64; shard-size 1–2,000; concurrency 1–8. Per-file scanner cap remains 5 MiB.

## Current non-goals

The runner does not provide compiler/LSP reference resolution, runtime call traces, database/file/queue lineage, scheduler dependencies, full multi-repository stitching, complete COBOL semantic analysis, or dynamic dispatch/reflection resolution. Shard topology is only as complete as the scanner's inventory, grammar support and static import evidence. Business-rule extraction/review, baseline execution, controlled transformation and independent verification remain separate gated workflow stages.

## common-agent-lib references

- [README](research/common-agent-lib/README.md)
- [PATTERNS](research/common-agent-lib/PATTERNS.md)
- [Architecture design](research/common-agent-lib/architecture-design.md)
- [Context assembly design](research/common-agent-lib/context-assembly-design.md)
- [Copilot runtime](research/common-agent-lib/copilot-agent-runtime.md)
- [CodeBuddy runtime](research/common-agent-lib/codebuddy-agent-runtime.md)
