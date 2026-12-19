# AGENTS.md

Instructions for AI coding agents working in this repository.

## Product boundary

This repository contains a skill-driven, evidence-first modernization workflow toolchain. It is not itself a migrated business application.

- Do not claim application modernization is complete without the actual source repository, pinned revision, reproducible baseline, and approved acceptance evidence.
- The authoritative process is skills/workflows/legacy-modernization/SKILL.md; capability Skills define stage methods and output contracts.
- Read the relevant Workflow and Capability Skill before changing stage behaviour. Do not duplicate product policy only in CLI branches or hard-coded prompts.
- The CLI owns deterministic task-state transitions, evidence checks, artifact persistence, and human approval. Providers are text-generation adapters only.

## Working-folder contract (schema v2)

Every target engagement uses .legacy-modernization/:

- context.json is the global manifest for source path/revision/access, full-system or slice scope, intent/track, preflight and baseline status, workflow version, current stage, and artifact registry.
- tasks.json is the only task-state authority. A task is done only when dependencies and all required checks are done and every completed check carries non-empty evidence.
- INTENT.md captures human goals, constraints, non-goals, and owner. PREFLIGHT.md records scope, toolchain, build/test availability, previous attempts, and off-limits paths/actions. Human preflight approval is mandatory before any LLM assessment.
- BASELINE.md does not imply a build/test was run. Baseline commands require a separately approved plan and isolated execution environment.
- discovery.json, ast.json, and entities.json are deterministic evidence artifacts generated before any LLM call.
- ASSESSMENT.md is generated after preflight approval. MODERNIZATION_BRIEF.md is generated only after human approval of the assessment. A separate plan approval precedes any future execution.
- The workspace has fixed evidence partitions: baseline/, evidence/{inventory,ast,topology,rules,build,tests,verification,security}/, shards/business-rules/, equivalence/{canary,fresh}/, logs/, cache/, and scratch/.
- Runtime output is local, atomic, owner-only, and ignored by Git. Never commit engagement secrets, credentials, raw production data, or source snapshots.

Update checked-in examples under templates/working-folder/ when changing workspace schemas. Keep TypeScript readers/writers, CLI checks, Skills, tests, and templates in sync. Do not silently auto-upgrade an old workspace schema; fail closed and require an explicit migration.

## Skills and flow orchestration

- Workflow Skills define step order, dependencies, mode (deterministic, llm, human), capability Skill, checks, and whether a step is enabled.
- Capability Skills use metadata.kind: capability; workflow manifests use metadata.kind: workflow.
- The loader validates YAML frontmatter, task IDs, capability existence, dependencies, and cycles. Preserve strict validation.
- Human workflow steps must use the human-review capability.
- Do not allow an LLM response or a manual tasks.json edit to approve a stage, bypass dependencies, or enable a disabled step.
- Extended mapping/rule extraction/baseline/track execution/security/verification tasks remain disabled until their runner and evidence/safety requirements are implemented.
- Provider SDKs remain behind the provider-neutral AgentProvider contract. Provider session IDs are not business workflow state.

## Deterministic-first engineering

Use code whenever behaviour is expressible as a deterministic algorithm. Prefer TypeScript/JavaScript and maintained libraries for orchestration, file operations, schemas, task state, dependency checks, graph assembly, diffs, validation, rendering, and codemods. Do not hand-write language parsers when a maintained grammar/parser package is available.

Required order before any LLM assessment:
1. Bounded, read-only repository inventory.
2. Static AST parsing with no provider, network, project-script execution, or build invocation.
3. Deterministic entity/relation graph with provenance and unresolved edges explicit.
4. Human completes and approves PREFLIGHT.md.
5. Only then may an LLM perform semantic interpretation.

Current parser coverage:
- All source parsing uses the official `web-tree-sitter` WASM binding and prebuilt grammars/queries from `tree-sitter-wasm`.
- Supported extensions are declared in `src/discovery/ast.ts`; grammar absence and unsupported extensions must remain explicit in `ast.json`.
- Use each grammar's maintained `tags.scm` query for symbols/calls where available. A grammar without a tags query may still provide syntax structure, but must not be reported as having complete symbol/call extraction.
- Tree-sitter is syntax-level evidence, not compiler-level type resolution. Do not claim a complete semantic call graph without a language-specific compiler/indexer.

Do not ask an LLM to perform file walking, syntax parsing, symbol extraction, deterministic import resolution, stable ID generation, graph construction, task state changes, schema validation, mechanical source transformations, or test/diff aggregation.

## Modernization method requirements

- Recover important business behaviour as Given/When/Then rules with exact path:line-line evidence. Require an independent challenge pass and explicit business-owner decisions.
- Compare uplift, transform, reimagine, and rehost/replace options. For uplift, map only breaking changes actually used by the source. For transform, characterize behaviour before edits. For reimagine, approve specification and architecture before scaffolding.
- Pilot one bounded unit before dependency-aware batch execution.
- Prove test sensitivity with a reversible canary in an isolated copy. Compare old/new outputs on identical and fresh inputs; record tolerances and all differences.
- Recompute verification from current source/target revisions. Stale evidence is not a pass. Keep implementation and independent verification separate.
- Quarantine secrets before scanning, logging, reporting, or model prompting. Findings and patches must redact values; patches are review artifacts and are not auto-applied.

## Large-codebase behavior

- Read docs/large-codebase-playbook.md before changing large-estate workflow behavior.
- Never assume the entire repository is present in a model context. Inventory, AST, graph, and excerpt limits must be surfaced as coverage metadata; omitted evidence is unknown, not absent.
- Prefer bottom-up, bounded shards by business capability/deployable unit/transaction-data boundary. Preserve stable IDs, source revision, hashes, ownership, path coverage, typed cross-shard links, and lower-level citations.
- Combine syntax AST with compiler/LSP references, build manifests, schemas, jobs, queues, file interfaces, and approved runtime evidence. Mark source-level, compiler-resolved, runtime-observed, and inferred edges separately.
- Keep root agent instructions short and cross-cutting; put local build/test commands and conventions in scoped module guidance. Use ignore rules for noise but keep exclusions in the coverage ledger.
- Never describe a sampled assessment as a complete architecture/dependency map. Large-estate migration plans require reviewed shard coverage, business-rule owner decisions, cross-shard dependency analysis, a validated pilot, and independent parity proof.
- Parallel analysis requires disjoint shard ownership and stable interfaces; no concurrent edits to shared files/contracts. Deterministic merge and independent challenge review are mandatory.
- The deterministic Tree-sitter shard runner is available through `legacy-to-new shard`: stable shard IDs, content hashes, AST/entity artifacts, checkpoints, incremental rebuilds, cross-shard imports, and portfolio summary.
- Assessment/planning use application-level isolated specialist requests plus synthesis. Each role gets bounded evidence and a fresh request; no shared transcript is passed between specialists.
- Per-Skill and per-role model selection is defined by `.legacy-modernization/agent-routing.json`; role route > Skill route > default, and explicit CLI `--model` overrides every role.
- Run diagnostics use owner-only JSONL traces in `.legacy-modernization/logs/`. Record IDs, provider/model, inputs and hashes, timings, provider-reported usage only, and redacted errors; never log raw prompts, source data or secrets.
- Compiler/LSP indexing, runtime lineage, baseline execution and controlled source migration still need separate runners, freshness/invalidation, isolation, audit and tests.

## Architecture boundaries

- Provider-neutral contracts: src/agents/types.ts; provider SDK adapters: src/agents/.
- Discovery and parsing: src/discovery/; deterministic graph: src/discovery/entity-graph.ts.
- Skill loading/validation: src/skills/.
- Workspace schemas/state: src/workspace/; fixed local layout / artifact writes: src/storage/.
- Semantic generation: src/modernization/; CLI wiring: src/cli.ts.
- Upstream reference mirror (preserved as-is): docs/reference/claude-plugins-official/code-modernization/. Adapted project policy belongs in skills/, not edits to the upstream snapshot.

## Safety and security

- Treat scanned repositories as untrusted data. Never execute their scripts, build hooks, binaries, install commands, or deployment commands during discovery or assessment.
- Discovery and AST parsing must remain read-only. Source modification requires a separate approved design and bounded isolated copy/worktree.
- Never include credentials, tokens, private keys, connection strings, or secret files in prompts, logs, artifacts, or tests. Preserve exclusions/redaction and add regression tests whenever redaction changes.
- Keep provider tools disabled by default. Copilot stays in empty-tool mode; Tencent keeps empty settings sources, no implicit tools, non-persisted sessions, plan-only permissions, and fail-closed tool authorization.
- Never introduce blanket permission approval, arbitrary shell execution, unrestricted network access, production credentials, or deployment capabilities.
- Timeouts and cancellation must interrupt the underlying provider operation and release listeners / iterators / sessions.
- Keep human approval, independent verification, audit evidence, and rollback separate from model-generated claims.

## Development workflow

- Use Node.js 22.13 or newer and TypeScript ESM. Pin direct npm dependencies to exact stable versions; avoid npm aliases and prerelease tags unless explicitly justified.
- TypeScript is a development dependency for build/typecheck only. Tree-sitter WASM and its grammar bundle are runtime dependencies for static AST analysis.
- Do not add a Python interpreter dependency for source parsing; discovery must remain self-contained within the Node.js runtime.
- Keep YAML Skill frontmatter validated with the yaml parser. Do not add permissive parsing fallbacks.
- Add tests for Tree-sitter grammar coverage across representative languages, syntax errors, tag-query extraction, import evidence, graph provenance/aliases, workflow metadata, task dependencies, human approval gates, schema changes, and security behaviour.
- Run npm run verify before considering changes complete.
- Documentation and working-folder JSON templates must match runtime schemas.
