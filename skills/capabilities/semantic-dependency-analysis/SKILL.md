---
name: semantic-dependency-analysis
description: Build a provenance-labelled semantic dependency overlay from compiler, LSP, runtime, build, data, file, queue, job, COBOL, and cross-repository evidence.
metadata:
  kind: capability
---

# Semantic Dependency Analysis

## Purpose and boundary

Produce `.legacy-modernization/semantic-graph.json` as an evidence overlay beside the existing Tree-sitter AST and entity graph. Do not overwrite `ast.json` or claim that the new overlay is a complete semantic model.

Run after repository discovery and AST/shard analysis:

```bash
npm run shard -- /path/to/repository
npm run semantic -- /path/to/repository
```

The semantic command is deterministic and local. It does not start a compiler, language server, database, queue, scheduler, or target executable. Compiler/LSP/runtime exports must be supplied in the expected evidence directory.

## Evidence precedence and confidence

Preserve the evidence channel on every relation:

- `compiler` / `lsp`: an external symbol index or language-server export, tied to a source revision and a stable symbol identity (for C/C++, prefer Clang USR plus compile database context).
- `runtime`: an observed span or dependency event from an approved, sanitized runtime capture. It describes the captured workload and period, not all possible execution paths.
- `build-manifest` / `cross-repository`: package, CMake, submodule, or explicitly exported repository edges.
- `cobol` / `jcl`: language-specific source statements and job records found by bounded extractors.
- `static-pattern`: literal API or SQL pattern matching; treat as a candidate and independently inspect the call and configuration context.
- `tree-sitter-syntax`: syntax-only references. These are never compiler-resolved calls.

High confidence is appropriate only when the source tool or syntax construct establishes the specific relationship. A syntactically plausible literal API hit can still be a false positive; do not promote it because an LLM agrees. Unknown or missing evidence must remain explicit.

## Imported compiler and LSP evidence

Place normalized JSON in `.legacy-modernization/semantic-evidence/compiler.json` or `lsp.json`:

```json
{
  "schemaVersion": 1,
  "producer": "clangd-index-exporter 0.1",
  "revision": "full-source-commit-sha",
  "edges": [
    {
      "source": {
        "repositoryId": "repo-main",
        "file": "src/FlightGearMain.cpp",
        "symbol": "fgMain::initialize",
        "usr": "c:@N@fgMain@F@initialize#"
      },
      "target": {
        "repositoryId": "repo-main",
        "file": "src/Subsystem.cpp",
        "symbol": "Subsystem::init",
        "usr": "c:@N@Subsystem@F@init#"
      },
      "type": "calls",
      "location": { "file": "src/FlightGearMain.cpp", "line": 120 },
      "confidence": "high"
    }
  ]
}
```

Supported relation names include `calls`, `references`, `inherits`, `implements`, `depends_on`, `reads_data`, `writes_data`, `reads_file`, `writes_file`, `publishes`, `subscribes`, `invokes`, `copies`, `performs`, `schedules`, and `triggers`. An endpoint can use `kind`, `name`, `repositoryId` or `repositoryUrl`, `file`, `symbol`, `usr`, and `line`. The normalizer accepts `source/target` or `from/to`, and `type` or `relation`.

This project currently imports normalized compiler/LSP edges; it does not invoke clangd or build a Clang index itself. For CMake-based C++ projects, generate a compilation database with CMake's `CMAKE_EXPORT_COMPILE_COMMANDS` option, then use clangd/Clang tooling with that exact compile configuration to produce or export resolved symbol/reference edges. Do not treat an index built without the right defines, include paths, generated headers, target, or source revision as authoritative.

## Cross-repository evidence

Place a normalized `schemaVersion: 1` `edges` document in `.legacy-modernization/semantic-evidence/repositories.json`. Use `repositoryId` consistently for each repository endpoint; `repositoryUrl` is accepted where no registry ID exists. Export explicit source-to-target repository edges from submodules, CMake FetchContent, package manifests, API clients, generated SDKs, and shared contracts. A repository link alone proves a configured dependency, not that a runtime path actually invokes it.

The local extractor also recognizes `.gitmodules`, CMake `FetchContent_Declare` / `find_package`, and `vcpkg.json` dependencies. These are manifest relationships, not symbol-resolved project dependencies.

## Runtime lineage

Place a sanitized OpenTelemetry JSON export at `.legacy-modernization/semantic-evidence/runtime.json`. The importer accepts standard OTLP JSON `resourceSpans/scopeSpans/spans` or a compact top-level `spans` array with `spanId`, `parentSpanId`, `name`, `attributes`, and optional `resource`.

Useful attributes include `service.name`, `code.filepath`, `code.function.name`, `db.sql.table`, `db.operation.name`, `messaging.destination.name`, `messaging.operation.type`, `file.path`, and `file.operation`. The graph can connect observed parent/child spans to service/symbol nodes and data, queue, and file resources.

Collect traces only with system-owner approval. Remove credentials, user identifiers, production data, and sensitive SQL values before import. Record workload, environment, time window, sampling policy, and missing instrumentation separately. A span absence is not evidence of an absent dependency.

## DB, files, queues, and scheduler patterns

The local pass inspects bounded source/config files for SQL table references, common C/C++ literal file I/O and queue API patterns, and simple scheduler configuration markers. It also captures COBOL/JCL candidates:

- COBOL: PROGRAM-ID, literal/dynamic CALL, PERFORM paragraph candidates, COPY, SELECT/ASSIGN, embedded SQL, CICS LINK/XCTL, and READQ/WRITEQ TS.
- JCL/PROC: JOB, EXEC PGM/PROC, DD DSN, and basic DISP read/write intent.
- COBOL business-rule candidates: 88-level names, data declarations, IF/WHEN/EVALUATE conditions, and MOVE/COMPUTE/arithmetic/data-operation statements.

These extractors are not full parsers. They do not expand macros/copybooks, resolve variable file names or dynamic SQL, infer queue names from configuration injection, resolve JCL symbolic parameters/PROC expansion/scheduler calendars, or prove the business meaning of a COBOL field. Report coverage and unresolved cases. Require a maintained compiler/parser and independent human review for critical interfaces.

## Required report

For each important edge, record source/target identity, edge type, evidence channel, revision, source location or span, confidence, validation owner, and status (confirmed/candidate/unresolved). Summarize coverage by repository, language, shard, and evidence channel. Separate confirmed dependencies from static candidates and unknown boundaries. Call out incomplete compiler databases, unsupported languages, unindexed repositories, unobserved runtime paths, and copybook/job expansions that were not resolved.

A semantic graph is a navigation and risk-discovery asset. It is not a proof of business equivalence, production topology, or exhaustive system completeness.
