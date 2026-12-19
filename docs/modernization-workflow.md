# Legacy Modernization Workflow

## 1. Skills define the process; code enforces it

The authoritative process lives under skills/:

- skills/workflows/legacy-modernization/SKILL.md is the Workflow Skill. Its YAML metadata declares stage order, dependencies, execution mode, required checks, and disabled stages.
- skills/capabilities/*/SKILL.md provide capability instructions, evidence requirements, and output contracts.
- The CLI validates the Skill graph, initializes tasks.json, enforces dependency and approval gates, invokes deterministic analyzers, and records evidence.
- Provider SDKs are text-generation runtimes only. They do not own workflow state, approvals, or artifacts.

Do not encode product policy only in TypeScript branches or prompts. Change the relevant Skill and its tests when changing workflow behaviour. Keep deterministic orchestration in TypeScript/JavaScript and prefer maintained parser/grammar packages over hand-written language parsers. Python may still be used for specialized offline analysis, but it is not a required runtime for source parsing.

## 2. Current runnable lifecycle

The CLI currently supports the following path:

1. **Workspace initialization** — create schema-v2 control files, decision records, evidence directories, and an empty entity graph.
2. **Repository inventory** — bounded, read-only file/configuration inventory.
3. **Static AST analysis** — no LLM, target script execution, or builds. Supported languages use the official `web-tree-sitter` WASM binding and prebuilt grammar/query bundle from `tree-sitter-wasm`; unsupported extensions and parse failures remain explicit.
4. **Entity graph** — deterministic files/symbols/packages/references with typed relations, aliases, and source provenance.
5. **Preflight human approval** — before any model-assisted assessment, a human completes PREFLIGHT.md and approves the scope, toolchain, environment, source revision, history, owners, and prohibited actions.
6. **Assessment** — the LLM interprets compact parser/graph evidence and bounded, redacted excerpts. It separates facts, hypotheses, unknowns, risks, and possible tracks.
7. **Assessment approval** — a human reviews and approves ASSESSMENT.md, including the recommended modernization track.
8. **Migration brief / plan** — create bounded work packages, owners, gates, acceptance criteria, verification, rollback, and track-specific methods.
9. **Plan approval** — the human approves MODERNIZATION_BRIEF.md. This is a plan checkpoint, not authorization to modify source code.

Command sequence:

~~~bash
npm ci
npm run init -- /path/to/legacy-repository
npm run discover -- /path/to/legacy-repository

# Complete INTENT.md and every unanswered field in PREFLIGHT.md.
npm run approve -- preflight /path/to/legacy-repository

AI_PROVIDER=copilot npm run assess -- /path/to/legacy-repository
# Review ASSESSMENT.md, then:
npm run approve -- assessment /path/to/legacy-repository

npm run plan -- /path/to/legacy-repository
# Review MODERNIZATION_BRIEF.md, then:
npm run approve -- plan /path/to/legacy-repository

npm run status -- /path/to/legacy-repository
~~~

The CLI blocks preflight approval while any required bullet field still contains UNANSWERED. Replace such markers with an answer or an explicit NOT APPLICABLE — reason. The tool does not infer intent from the source repository.

## 3. Working folder is the control plane

Each target repository gets a local .legacy-modernization/ directory, ignored by Git and created with restrictive permissions. Schema-v2 examples live in templates/working-folder/.

### Control records

| File | Responsibility |
|---|---|
| context.json | Engagement manifest: target, source revision/access, scope, intent/track, preflight/baseline status, workflow version, current stage, and artifact registry. |
| tasks.json | Sole task-state machine: dependencies, execution mode, enabled/blocked state, required checks, evidence paths, timestamps, and notes. |
| INTENT.md | Human statement of business problem, desired outcomes, constraints, non-goals, preferred path, and owner. |
| PREFLIGHT.md | Source boundary, whole system or slice, included/excluded paths, toolchain/build/test availability, previous attempts, owners, and off-limits actions. |
| BASELINE.md | Explicit baseline status and pinned source/environment metadata. Initialization does not run build/test. |

### Deterministic evidence and later artifacts

| File | Responsibility |
|---|---|
| discovery.json | Bounded file/config inventory, language counts, manifests, build systems, entry points, and exclusions. |
| ast.json | Parser identity, declarations/imports/calls, line ranges, syntax diagnostics, unsupported languages, and coverage limits. |
| entities.json | Versioned graph with file/symbol/package entities, typed relations, aliases, provenance, confidence, and unresolved edges. |
| ASSESSMENT.md | Semantic assessment after static evidence and approved preflight. |
| MODERNIZATION_BRIEF.md | Human-reviewable plan after the assessment has been approved. |
| TOPOLOGY.json / TOPOLOGY.html | Source-grounded module topology and business journeys; JSON remains authoritative, HTML is only a view. |
| BUSINESS_RULES.md / DATA_OBJECTS.md | Cited Given/When/Then rules, data concepts, and ownership/flow evidence. |
| RULE_REVIEWS.json | Business-owner outcomes: confirmed, rejected, duplicate, or unresolved. |
| DELTA_CATALOG.md | Target-version changes mapped to concrete source usages; used only for uplift decisions. |
| BASELINE.md / PLAYBOOK.md | Reproducible legacy baseline and approved staged execution playbook. |
| VERIFICATION.md / VERIFICATION.json | Independent clean reruns, rule/test traceability, canary and fresh-case evidence, per-module verdicts. |
| SECURITY_FINDINGS.md / REPORT.html | Redacted security findings and generated human-readable report. |
| EVIDENCE_MANIFEST.json | Source revision, tool fingerprints, artifact paths/hashes, timestamps, and staleness links. |

Evidence directories separate inventory, AST, topology, rules, build, tests, verification, and security. Large rule extraction is sharded under shards/business-rules/. Equivalence canaries and previously unused test cases are isolated under equivalence/canary/ and equivalence/fresh/. Logs, cache, and scratch data are separate.

All runtime artifacts are local. File writes are atomic and owner-only where supported. Do not put credentials, production secrets, or raw production datasets in the workspace. Source remains read-only during discovery and assessment.

### Task completion semantics

A task is done only when every required check is done, every required check has non-empty evidence, and every dependency is done. Human approval is a distinct task. A report, successful model call, edited JSON, or unverified claim does not mark work complete. A relevant input/source revision change makes dependent evidence stale and requires recomputation.

## 4. Deterministic discovery and AST before any LLM

1. **Repository inventory** — TypeScript file walking and manifest rules identify source/configuration files, exclude generated/dependency/secret files, and record truncation.
2. **Static AST parsing** — no LLM, network, package scripts, compiler builds, or execution of target source code.
   - Supported languages: `web-tree-sitter` WASM runtime plus prebuilt grammars and `tags.scm` queries from `tree-sitter-wasm`.
   - Symbol extraction uses maintained grammar tags queries where available; TypeScript / TSX have an additional standard Tree-sitter query for declarations and calls.
   - Import nodes are identified from the syntax tree, with language-specific module literal extraction.
   - Unsupported extensions and missing grammar assets are recorded in `ast.json`. A grammar without a tags query may provide syntax parsing without complete symbol/call extraction.
   - TypeScript is a development dependency for build/typecheck only; there is no compiler-API parser alias or required Python AST subprocess.
3. **Entity graph** — deterministic construction from file inventory and AST facts. Relations include contains, imports, depends_on, and calls.
4. **Human preflight** — a read-only source scan can precede preflight, but no model assessment or command execution may proceed until the owner confirms the boundary and permitted actions.
5. **Semantic assessment** — only then may a configured provider receive compact AST/graph summaries and bounded, redacted source excerpts.

The parser never runs old build scripts, tests, install hooks, binaries, or deploy commands. Syntax errors, parser failures, unsupported extensions, and truncation remain explicit.

The entity graph follows the entities-as-nodes / typed-relations-as-edges pattern from Anthropic's [Knowledge graph construction with Claude](https://platform.claude.com/cookbook/capabilities-knowledge-graph-guide). This project grounds its first graph layer in parsers and path/line evidence; semantic enrichment must remain a separate attributed layer and must not overwrite deterministic AST facts.

## 5. Absorbed modernization method

The full upstream Claude Code Modernization plugin is preserved at [docs/reference/claude-plugins-official/code-modernization](reference/claude-plugins-official/code-modernization/). This repository adapts its methods into our own Skill contracts and deterministic runner rather than treating Claude-specific hooks as executable here.

### Preflight before expensive or risky work

Confirm whole-system versus slice scope; included/excluded paths; exact source revision; runtimes, compilers, package managers and versions; whether this environment can build and test this exact source; custom infrastructure; previous attempts; known behavioural traps; owner; protected data and off-limits actions. Tool presence is not proof that a target project builds. Any build/install/test execution requires a separately approved command, working copy, environment, and side-effect description.

### Topology and business rules

Map entry points, modules, calls/imports, data boundaries, integrations, and important user/business journeys. Keep static edges distinct from semantic flow hypotheses. Large maps and extractions should be sharded by module/capability and merged deterministically.

Business rules are testable observable behaviour, not class names or comments. Express each as Given/When/Then with negative and boundary cases, exact path:line-line citations, affected journeys/data, priority, confidence, test coverage, and open questions. A second independent pass must challenge each rule against callers, tests, and neighbouring rules. Business owners separately confirm, reject, deduplicate, or leave it unresolved.

### Select the correct track

| Track | Method | Key proof |
|---|---|---|
| Uplift | Pin source/target versions; map only actually used breaking changes; build dual-target harness; one-unit pilot; then dependency-aware batches. | Target-version delta catalog and dual-target comparisons. |
| Transform | Characterization tests before edits; idiomatic module transformation; side-by-side implementations. | Same-input old/new equivalence and test-sensitivity canary. |
| Reimagine | Mine a reviewed specification; draft target architecture; independent architecture critique; human checkpoint before scaffolding. | Requirement/rule-to-service/contract/test traceability. |
| Rehost / replace | Define system slice and external contracts; assess coexistence, cutover and data ownership. | Contract, data migration, rollout, and operational acceptance evidence. |

Do not force uplift when most code would be rewritten. Do not begin parallel scaffolding or module batches before the corresponding human checkpoint.

### Pilot and independent proof

Pin source revision and environment. Create characterization tests before edits. Pilot one representative unit and stop for human approval. Scale only in dependency-aware batches. Verification must be independent of the implementation agent: clean rerun, accepted-rule-to-test mapping, reversible fault-injection canary in an isolated copy, old/new comparison on shared inputs, fresh previously unused boundary cases, explicit tolerances, and per-module verdicts. Recompute from current artifacts and revisions; stale test output is not a pass. Store a proof pack reproducible by another engineer.

### Security hardening

Quarantine secret-bearing paths/values before scan, logs, reports, or prompts. Use deterministic scanners where possible; triage evidence with clear confidence and severity. A patch is a reviewable artifact, not an automatic write to the legacy source. Re-run security and regression checks after the owner applies it.

## 6. Which work uses code and which uses an LLM

| Work | Preferred implementation |
|---|---|
| File walking, exclusions, manifests, language/build detection | TypeScript |
| Syntax parsing for supported languages | Tree-sitter WASM + maintained grammar/tag queries |
| Languages without bundled grammar/query coverage | Explicitly unsupported or syntax-only; never claim semantic resolution |
| Stable IDs, aliases, import resolution, relation graph | TypeScript |
| Task dependencies, progress, required checks, approval gates | TypeScript |
| Path validation, redaction, JSON validation, artifact writes, hashes | TypeScript |
| Diffing, shard/merge, report rendering, codemods, test aggregation | TypeScript / Python scripts |
| Ambiguous business semantics, rule interpretation, architecture trade-offs | LLM with evidence and human review |
| Scope, acceptance, architecture, business-rule approval, release decisions | Human owner / independent verification |

An LLM is not a replacement for a parser, test runner, graph builder, schema validator, rule engine, diff tool, or approval state machine.

## 7. Enabled and disabled capabilities

The current CLI enables workspace initialization, read-only discovery, AST analysis, entity graph, preflight approval, assessment, assessment approval, plan generation, and plan approval.

Skills and task contracts also define system mapping, sharded business-rule extraction/review, baseline capture, target-version delta analysis, transform characterization, reimagine specification/architecture, security hardening, controlled execution, and independent verification. These steps remain **disabled** until their command runners, structured evidence handling, safety controls, and tests are implemented. The presence of a Skill or copied upstream implementation does not mean the stage is runnable by this CLI.

Controlled execution must remain disabled until isolated worktrees/containers, file/tool allowlists, credential isolation, network/resource limits, cancellation/cleanup, audit artifacts, independent Reviewer/Judge execution, repeatable parity tests, and rollback are implemented and tested.

A successful assessment or plan is not evidence that a business application has been migrated. Actual modernization requires the target source repository, pinned revision, reproducible baseline, business invariants, owner approvals, and acceptance evidence.


## 8. Large-codebase operating mode

For estates with hundreds of thousands or millions of lines, use the [Large-Codebase Modernization Playbook](large-codebase-playbook.md). It defines a coverage-first, shard-based process: pin source revisions; profile repositories and languages; preprocess code, data, jobs, and interfaces deterministically; partition by cohesive capability; summarize bottom-up; validate cross-shard and implicit data dependencies; review business rules; and migrate in dependency-aware waves with independent equivalence proof.

The current CLI is an initial bounded discovery and assessment tool, not a million-line map/reduce engine. It has hard caps of 3,000 inventory files, 2,000 AST files, 24 context excerpts / 36,000 characters, and capped AST/graph records in the assessment payload. A truncated inventory or AST must be treated as incomplete evidence. Assessments must describe their observed coverage and cannot claim full-estate architecture, dependency absence, or a complete migration roadmap from sampled records.

Detailed topology, business-rule extraction/review, shard orchestration, baseline execution, controlled transformation, and independent verification remain disabled until their runners and evidence/safety contracts are implemented and tested. The large-codebase playbook is the required target operating procedure; it does not misrepresent disabled automation as available CLI functionality.


## 9. Agent orchestration, model routing, tracing, and resumable shards

Assessment and planning use bounded, application-level specialists: four roles plus synthesis for assessment; three roles plus synthesis for planning. Every specialist starts a fresh provider request with a curated evidence subset; no shared conversation transcript is passed between roles. Only bounded specialist memos and deterministic coverage facts reach synthesis. This is not a generic multi-agent framework.

Each engagement receives `.legacy-modernization/agent-routing.json`. It defines `strong`, `balanced`, and `economy` profiles, Skill defaults, role overrides, a parallelism cap, and a summary budget. Role route overrides Skill route; Skill route overrides the default profile. Explicit CLI `--model` overrides all roles. Profile model strings must be exact IDs supported by the selected adapter; product/model family names are not automatically normalized.

Each CLI discovery/shard/assessment/planning run writes correlated JSONL under `.legacy-modernization/logs/`. Events include run/trace/correlation IDs, sequence, stage, role, provider/model/profile, timeout, duration, prompt/system-prompt hashes and byte counts, input references, output hashes/sizes, provider-reported usage if exposed, and redacted error/stack details. Raw prompts, source excerpts, credentials, and full model responses are excluded. This adapts the local common-agent-lib event/cache/context boundaries without importing a general runtime framework; see [agent orchestration and shard engine](agent-orchestration-and-shards.md).

Large repositories should use `legacy-to-new shard` / `npm run shard -- ...`, not the bounded `discover` command. The runner groups source files by nested manifest/module roots and deterministically subdivides oversized groups by SHA-256 path-prefix. Every shard has a stable ID, content input hash, parser fingerprint, AST/graph output hashes and checkpoint. Cache reuse requires matching fingerprints, output hashes and basic parsed structure. AST merge is path-sorted; the global graph is rebuilt against the full observed inventory so relative imports across shards can resolve. Portfolio output records coverage, cache/rebuild counts, graph stats and cross-shard imports.

The command defaults to 100,000 inventoried files, depth 24, 500 files per shard, and concurrency 4. Bounds: max-files 1..1,000,000; max-depth 1..64; shard-size 1..2,000; concurrency 1..8. Use `--force` to bypass cache. The scanner's 5 MiB per-file cap and supported grammar list still apply.

The graph remains syntax-level. Compiler/LSP references, runtime lineage, database/file/queue flows, scheduler order, reflection/dynamic dispatch, multi-repository stitching, and COBOL semantic analysis are not inferred by this runner.
