# Large-Codebase Modernization Playbook

## Purpose

Use this operating mode for legacy systems whose size, age, language mix, or repository topology makes whole-repository reading unreliable: hundreds of thousands to millions of lines, monorepos, multi-repository estates, or mainframe workloads.

The governing rule is **map the system through bounded evidence, not through a giant prompt**. Do not ask a model to ingest an entire codebase and improvise a migration roadmap. Deterministic tools establish structure and provenance; bounded AI passes summarize evidence and surface questions; engineers and business owners validate meaning and make decisions.

This playbook supplements the runnable lifecycle in [modernization-workflow.md](modernization-workflow.md). It does not silently enable workflow stages whose runners are not implemented.

## Operating principles

1. **Pin the evidence.** Record repository URLs, commit IDs, branches, submodules, worktrees, source snapshots, tool versions, configuration, and capture timestamps. A map without a source revision is not reproducible.
2. **Separate a repository from a system.** The real system may span repositories, databases, queues, schedulers, batch jobs, file transfers, configuration, infrastructure, and external services.
3. **Never equate a sample with full coverage.** Every inventory, parser, graph, excerpt, and shard must report coverage and omissions.
4. **Keep facts separate from interpretation.** Syntax-backed edges, compiler-resolved references, runtime observations, and AI hypotheses are different evidence classes.
5. **Partition by cohesion and ownership.** Prefer business capabilities, services, deployable units, transaction families, or bounded contexts over arbitrary file-count or line-count splits.
6. **Summarize bottom-up.** File/program → module/package → subsystem/business capability → system portfolio. Preserve links to lower-level evidence at every level.
7. **Use humans for decisions that require context.** Business invariants, acceptable differences, regulatory obligations, target architecture, migration order, and cutover are not model approvals.
8. **Modernize incrementally.** One representative pilot, then small dependency-aware waves with continuous equivalence checks and rollback.

## End-to-end procedure

### 0. Establish engagement boundary and authority

Identify the accountable technical owner, business owner, security contact, and architecture reviewer. Pin every source repository to a commit. Record whether the engagement covers a complete application, a bounded capability, a platform, or a portfolio of repositories.

Create an explicit source boundary:
- in-scope repositories, directories, generated sources, schemas, job definitions, configuration, and test assets;
- excluded or sensitive paths and data classes;
- read-only discovery permissions;
- prohibited actions, credentials, network access, and production environments;
- the exact approval required before installing dependencies, running builds/tests, connecting to runtime systems, or executing migration code.

Treat source repositories as untrusted input. Do not run their scripts, build hooks, binaries, installers, or deployment commands during discovery.

### 1. Build a scale and coverage profile

Record a baseline profile before interpreting architecture:

| Dimension | Capture |
|---|---|
| Size | Physical LOC and, where available, logical LOC; source-file count; repository count; largest directories; measurement tool and version |
| Composition | Language counts, file types, generated/vendor code, binaries, schemas, configuration, documentation, test code |
| Topology | Repositories, monorepo packages, submodules, nested repositories, deployable units, runtime environments |
| Build structure | Build manifests, dependency/workspace graphs, compiler versions, target frameworks, build/test entry points |
| Ownership | CODEOWNERS, team boundaries, module owners, business owners, criticality and support status |
| Runtime structure | APIs, UI entry points, schedulers, batch jobs, message consumers/producers, data stores, file interfaces, external systems |
| Evidence availability | Tests/fixtures, deployment manifests, sanitized logs/traces, job histories, database lineage, incident records, architecture documents |

Classify files before analysis: first-party source, generated source, vendored/third-party code, build output, tests, infrastructure, schema/data definitions, and documentation. Exclusions must be reviewed: generated files can be important when the generator or generated contract is part of the migration.

Produce a coverage ledger containing included/excluded paths, reasons, file and line counts where measured, unsupported languages, oversized files, parser failures, and uninspected repositories. Do not silently convert an incomplete inventory into a complete-system claim.

### 2. Prepare a navigation and context harness

Keep always-loaded repository guidance short and cross-cutting. Put module-specific build commands, conventions, code ownership, and known hazards in scoped subdirectory instructions (for example, AGENTS.md or CLAUDE.md files where supported). Skills should load specialized methods only for the relevant task.

Maintain a codebase map that describes each top-level directory, repository, package, and deployable unit in one or two sentences. For very wide monorepos, layer these maps: portfolio → repository → subsystem → package. Start analysis from the narrowest relevant directory; use full-repository scope only for portfolio-wide questions.

Use ignore rules to remove dependency trees, build artifacts, coverage output, vendored mirrors, and generated noise from default navigation. Keep these rules distinct from source-completeness accounting: exclusions remain listed in the coverage ledger. Never exclude a generated schema, copybook, contract, or source generator that carries migration-relevant behaviour.

Use language-aware tools for symbol-level work:
- LSP/compiler indexes for definitions, references, implementations, types, and inheritance;
- build-system dependency queries for actual project/package relationships;
- AST/grammar tooling for syntax and language-neutral structure;
- grep/search only after narrowing by repository, package, path, file type, and symbol;
- static-analysis and security tools for deterministic findings.

Refresh or invalidate indexes when source revisions change. Search results from a stale index are not current evidence.

### 3. Perform deterministic, multi-channel preprocessing

Run read-only analyzers first and record tool versions, configuration, and input revision. Build separate evidence layers.

**Source structure**
- file and module inventory, manifests, package/deployment boundaries;
- AST declarations, imports, syntactic calls, inheritance and interface relationships where supported;
- compiler- or LSP-resolved references where available;
- unresolved imports, dynamic dispatch, reflection, macros, generated code, and unsupported syntax.

**Data and integration structure**
- database schemas, tables, views, stored procedures, triggers, indexes, and migration history;
- copybooks, record layouts, file formats, fixed-width records, shared memory, global state, and serialization contracts;
- message topics/queues, event schemas, API specifications, RPC contracts, and external service clients;
- file reads/writes, transfers, ETL pipelines, scheduled jobs, job dependencies, and restart/recovery behaviour;
- configuration, feature flags, secrets boundaries, deployment descriptors, and environment-specific wiring.

**Operational behaviour (only when separately approved)**
- sanitized traces, call telemetry, transaction/job histories, access patterns, production dependency observations, and incident evidence;
- workload frequency, peak windows, batch schedules, latency, throughput, and failure/retry characteristics.

Static source analysis will miss implicit coupling through shared tables/files, global state, scheduler ordering, reflection, dynamic dispatch, configuration, and operational conventions. Runtime evidence can surface these relationships, but its collection requires a separate permission and data-protection review. Label each edge with its evidence source and confidence.

For COBOL/mainframe estates, include more than program calls: copybooks and record layouts, JCL/job streams, transaction monitors, CICS/IMS entry points, DB2/VSAM datasets, MQ interfaces, batch calendars, screen maps, shared files, restart checkpoints, and operational handoffs. Use a maintained COBOL parser or specialist static-analysis tool where syntax/semantic coverage is required; do not pretend a generic grammar produces a complete mainframe dependency model.

### 4. Partition the estate into bounded shards

Create a stable shard manifest before asking an LLM to summarize the system. A shard should be a cohesive unit with an accountable owner and explicit boundary, for example:
- a service or deployable package;
- a business capability or bounded context;
- a set of batch programs and their shared data contracts;
- a transaction family, integration boundary, or migration seam.

Do not split solely by equal line counts. A shard that cuts through a transaction, shared schema, or tightly coupled call cluster creates misleading summaries. Shared infrastructure and data contracts may have their own cross-cutting shards and must remain visible from dependent shards.

Every shard record should contain:
- stable shard ID, parent ID, name, owner, business capability, criticality, and rationale;
- source repository and pinned revision;
- include/exclude path patterns and any overlapping/shared files;
- entry points, packages, tests, data objects, jobs, interfaces, and deployment units;
- incoming/outgoing cross-shard edges and unresolved dependencies;
- inventory/AST/runtime evidence coverage and unsupported-language counts;
- input artifact hashes, generated summary hash, tool versions, timestamp, status, reviewer, and open questions.

Set shard size by evidence and model context budgets, not a universal LOC threshold. If a shard is too large to summarize with citations, divide it at a real module/business boundary. If it is too small to understand its data ownership or caller/callee context, include the required neighbouring boundary evidence without expanding the shard's ownership.

### 5. Use iterative, bottom-up summarization

Run independent bounded passes rather than one whole-repository prompt:

1. **File/program pass:** summarize role, entry points, declarations, side effects, data reads/writes, errors, security checks, and tests using exact path:line evidence.
2. **Module pass:** combine related file/program summaries with their internal dependency edges, public contracts, data ownership, and unresolved links.
3. **Capability/subsystem pass:** synthesize module summaries into business journeys, transaction boundaries, external dependencies, operational flows, and failure/recovery behaviour.
4. **Portfolio pass:** combine subsystem summaries into system boundaries, shared services/data, migration seams, critical cross-system dependencies, and sequencing options.

Every summary must carry:
- source revision and shard IDs used;
- facts with path/line or artifact references;
- inferences and confidence, clearly labelled;
- unresolved questions and contradictory evidence;
- coverage counts and omitted files/records;
- links to lower-level evidence instead of copying all source text upward.

Use a second, independent challenge pass to search for missing callers, write paths, negative cases, cross-shard dependencies, and contradictions. A summary without underlying evidence is a navigation aid, not proof.

### 6. Map dependency and data flows across shard boundaries

Build a cross-shard dependency register, not just per-module call graphs. Include:
- source-level imports/calls and compiler-resolved symbol references;
- API/event/message contracts and consumer/producer links;
- shared tables, stored procedures, files, record layouts, copybooks, and ownership;
- batch/job scheduling, transaction ordering, restart/checkpoint rules;
- shared configuration, global state, authentication/authorization, and identity propagation;
- deployment, network, and operational dependencies.

Distinguish confirmed edges from candidate edges. Each edge needs source and target IDs, direction/type, evidence, confidence, and a validation owner. Missing runtime visibility must be recorded as an unknown, not an absent dependency.

### 7. Recover and validate business rules

Extract observable rules from the code, tests, schemas, configuration, and approved operational artefacts. Write each as Given / When / Then, with:
- positive, negative, boundary, error, retry, and idempotency cases;
- exact source path:line-line references and test references;
- affected journeys, data objects, interfaces, and shards;
- rule ID, priority, confidence, assumptions, and open questions.

Run an independent challenge pass against callers, tests, downstream consumers, and data writes. Business owners must confirm, reject, deduplicate, or mark each rule unresolved. Do not use comments or model output as authority when executable behaviour conflicts.

For critical rules, identify how equivalence will be tested before selecting a modernization path. Keep regulatory, financial, security, data-retention, and operational invariants explicit.

### 8. Assess and prioritize with evidence

Rank candidate work packages using a human-approved rubric that considers business criticality, dependency blast radius, data sensitivity, change frequency, technical complexity, coupling, test maturity, operational risk, and expected business value. Code complexity metrics are signals, not a standalone priority score.

For each package record readiness, owners, source/test coverage, dependencies, unresolved edges, target compatibility, implementation options, acceptance checks, rollback, and stop conditions. Separate verified facts, static-analysis results, runtime observations, AI-generated hypotheses, human decisions, and unknowns.

If source inventory, AST, graph, excerpts, or runtime data are truncated, limit conclusions to observed evidence and list exactly what is missing. A partial map may nominate a discovery pilot; it must not be presented as a complete modernization roadmap.

### 9. Select the modernization approach per boundary

Compare rather than assume one track for the entire estate:

| Approach | Use when | Required proof |
|---|---|---|
| Rehost | The immediate goal is infrastructure/platform movement while preserving behaviour. | Environment compatibility, operational parity, deployment and rollback evidence. |
| Uplift | The current architecture remains viable and version/platform changes are bounded. | Only actually used breaking changes mapped to call sites; dual-target tests; pilot. |
| Transform | Modules can be changed incrementally behind stable contracts. | Characterization tests, old/new same-input comparisons, contract and integration tests. |
| Reimagine | Business needs or architectural constraints justify materially different design. | Owner-approved rules/specification, independent architecture critique, traceability to tests. |
| Replace | A product/service can safely assume a bounded capability. | Data migration, interface, coexistence, reconciliation, cutover, and exit evidence. |

Different shards may use different approaches, but cross-shard contracts and data ownership must remain coherent.

### 10. Establish baseline and prove one pilot

Before editing source:
- pin the exact legacy revision and toolchain;
- record approved build/test commands and environment;
- capture reproducible baseline outcomes and hashes;
- create characterization tests for accepted business rules;
- check whether tests detect an intentionally introduced reversible fault in an isolated copy;
- define output tolerances, ordering, timestamps, IDs, rounding, and nondeterminism.

Select one representative, moderately complex shard with clear ownership and observable acceptance criteria. Avoid beginning with the easiest toy example or the highest-risk boundary. Implement only after separate execution approval, run independent verification, and stop for human review.

For data-heavy or transaction systems, compare old/new outcomes on the same controlled inputs and compare side effects: rows written, events emitted, files produced, sequence/order, retry behaviour, and audit records. Use sanitized fixtures; never replay production data without approval.

### 11. Expand in dependency-aware waves

After the pilot passes, group work into small waves using the dependency graph and owner availability. Prioritize low-coupling seams that reduce risk for later waves, while protecting high-criticality shared contracts.

For each wave:
1. freeze the input revision and contract assumptions;
2. assign one owner per shard and avoid concurrent edits to the same files/contracts;
3. make the smallest bounded transformation;
4. run shard-level tests and cross-shard contract/integration tests;
5. compare old/new outcomes and side effects;
6. complete independent review and security checks;
7. update the evidence manifest and downstream invalidation list;
8. obtain the next human approval before rollout expansion or cutover.

Prefer compatibility adapters, strangler seams, feature flags, shadow/read-only comparison, and reversible cutover where appropriate. Keep old and new paths observable during coexistence. Define rollback triggers before deployment; do not use a big-bang rewrite as the default.

### 12. Maintain evidence, freshness, and progress

Keep a machine-readable portfolio ledger with status per repository, shard, rule, work package, and verification gate. Track source revision and dirty state, file/parser coverage, shard completion and reviewer sign-off, business rules confirmed/unresolved, tests linked to accepted rules, parity results and tolerated differences, security findings, and downstream artifacts invalidated by source/tool/config changes.

A source change invalidates the affected file evidence and all dependent summaries/edges/rules/tests. Recompute only the affected closure when the dependency model is reliable; otherwise mark the enclosing shard stale. Never treat stale indexes or evidence from another revision as a pass.

Use stable identifiers and deterministic merges. Preserve the full provenance chain from system-level statements back to shard summaries and exact source evidence.

## Recommended artifact layout

Use the existing .legacy-modernization workspace partitions and extend them as needed:

| Artifact | Purpose |
|---|---|
| coverage/PROFILE.md and coverage/coverage.json | Scale profile, included/excluded boundaries, coverage and truncation ledger |
| shards/manifest.json | Stable shard definitions, ownership, revisions, paths, dependencies, statuses |
| shards/<shard-id>/ | Per-shard inventory, AST, graph, summaries, rule candidates, review decisions |
| evidence/topology/ | Local maps and cross-shard/system maps with typed evidence |
| evidence/rules/ | Rule IDs, citations, challenges, owner decisions and test traceability |
| evidence/build/ and evidence/tests/ | Approved reproducible baseline and test results |
| equivalence/ | Same-input comparisons, side-effect diffs, canaries, fresh cases and tolerances |
| EVIDENCE_MANIFEST.json | Source/tool fingerprints, artifact hashes, timestamps and freshness links |

The system-level report should link to these records, not embed entire ASTs or source files.

## Agent operating pattern

For large estates, use specialized work streams with explicit non-overlapping ownership:
- inventory/coverage analyst;
- language/static-analysis specialist;
- data and integration lineage analyst;
- one analyst per bounded business capability;
- independent challenge/reviewer;
- business owner for rule and cutover decisions.

Parallel work is appropriate only after the shard manifest and interfaces are stable. Do not let agents edit shared source or merge contradictory topology independently. A coordinator owns the portfolio ledger and deterministic merge. An independent reviewer must not simply reuse the implementation agent's summary as its evidence.

## Current toolchain limits and safe use

The current CLI has a lightweight `discover` mode (3,000 files / depth 12) and a large-repository `shard` mode. Shard defaults are 100,000 inventory files / depth 24, with module-based path-hash shards of up to 500 files. Each shard has content input hashes, a parser fingerprint, AST/graph output hashes and a checkpoint. Matching checkpoints are reused; changed/corrupt inputs or outputs rebuild the affected shard. The merged AST is path-sorted, and the global graph is rebuilt against the complete observed inventory so relative imports across shards can resolve. A portfolio summary records coverage, cache hits/rebuilds and cross-shard imports.

Hard limits:
- repository inventory: explicit maximum 1,000,000 files; directory depth maximum 64; individual files remain capped at 5 MiB;
- shard size: 1..2,000 grammar-candidate files; concurrency: 1..8;
- source excerpts: at most 24 files and 36,000 characters in total, with up to 5,000 characters per file;
- assessment payload: at most 500 inventory paths, 1,500 declarations, 2,000 imports, 2,000 calls, 1,500 graph entities, and 2,000 graph relations.

The service reports these totals and omissions and samples AST/graph records across their ordered inputs rather than silently presenting an initial prefix as a complete map. The source excerpt pack remains deliberately bounded and ranked; it is not a whole-repository read.

The CLI now implements stable shard manifests, per-shard Tree-sitter AST and local graph artifacts, SHA-256 input/output fingerprints, checkpoint validation, incremental rebuilds, deterministic AST merge, cross-shard relative-import resolution and portfolio aggregation. Use `npm run shard -- /path/to/repo --max-files 100000 --shard-size 500 --concurrency 4`; `--force` bypasses checkpoints. Removed/renamed shard directories are retained as local historical artifacts and are reported as orphaned IDs; the manifest defines the active set.

The runner does **not** implement compiler/LSP indexing, runtime lineage ingestion, full multi-repository stitching, complete semantic topology mapping, business-rule extraction/review, baseline execution, controlled transformation or independent verification. Those stages remain disabled. The AST/graph are syntax-level; missing imports, dynamic dispatch, shared database/file dependencies and runtime edges remain unknown unless separately evidenced.

## Source material and adaptation

This playbook adapts the large-codebase context/harness, layered guidance, scoped navigation, ignore/noise reduction, LSP navigation, and specialist skill patterns in:
- [Anthropic — How Claude Code works in large codebases: Best practices and where to start](https://claude.com/resources/articles/how-claude-code-works-in-large-codebases-best-practices-and-where-to-start) (May 14, 2026).
- [Anthropic — COBOL modernization with AI: breaking the cost barrier](https://claude.com/resources/articles/how-ai-helps-break-cost-barrier-cobol-modernization) (February 23, 2026): automated discovery, planning with expert oversight, and component-by-component implementation with continuous validation.
- [Thoughtworks — Claude Code and COBOL modernization: What's the reality?](https://www.thoughtworks.com/insights/articles/claude-code-cobol-modernization-reality) (March 2, 2026): chunking, local summaries, entity extraction, relationship inference, higher-level synthesis, static/dynamic scaffolding, and human-in-the-loop review.
- [Claude Fast — Claude Code in Large Codebases: The Complete Playbook](https://claudefa.st/blog/guide/development/large-codebase-playbook): layered context, deliberate scope, codebase maps, ignore rules, scoped commands, and LSP navigation.

The cited articles are practice references, not proof that this repository has implemented every capability described above.
