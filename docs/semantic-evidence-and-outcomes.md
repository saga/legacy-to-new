# Semantic evidence layer and modernization outcomes

## Why there are two graphs

`entities.json` remains the small deterministic Tree-sitter-oriented graph used by the existing workflow. Its `calls` edges are syntax observations, not resolved call targets.

`semantic-graph.json` is an independent evidence overlay. Each edge has a type, evidence channel, revision/location and confidence. Compiler/LSP edges are imported from an external normalized index; runtime edges are imported from an approved OpenTelemetry capture; static-pattern and COBOL/JCL extractors are deliberately marked as candidates. The overlay does not rewrite the original AST graph.

Run it after discovery or shard analysis. The `semantic` command reads the existing `.legacy-modernization/discovery.json` and `ast.json`; it does not silently launch a new repository scan or rebuild shards. For a large source tree, run `shard` first so the discovery and AST artefacts represent the sharded analysis:

```bash
npm run shard -- /path/to/repository
npm run semantic -- /path/to/repository
```

Output: `.legacy-modernization/semantic-graph.json`. The command is local and read-only with respect to source code. It reads optional evidence files from `.legacy-modernization/semantic-evidence/`.

## Evidence adapters

| File | Producer / source | What it adds |
|---|---|---|
| `compiler.json` | Compiler or compiler-index exporter | Definition/reference/call/inheritance relationships with stable symbol identity such as Clang USR |
| `lsp.json` | LSP index exporter | Resolved definitions/references and cross-file symbol links |
| `runtime.json` | Approved, sanitized OpenTelemetry export | Observed service/function parent-child spans, DB table operations, messaging destinations and file I/O |
| `repositories.json` | Repository/dependency registry exporter | Cross-repository edges with repository identities |

The JSON edge envelope is `schemaVersion: 1`, optional `producer` and `revision`, and an `edges` array. Each edge supports `source/target` or `from/to`, `type/relation`, optional `location`, `confidence` and `detail`. Endpoints support `repositoryId` or `repositoryUrl`, `file`, `symbol`, `usr`, `kind`, `name` and `line`. See [semantic-dependency-analysis](../skills/capabilities/semantic-dependency-analysis/SKILL.md) for the full example and relation list.

For CMake C++ projects, the compiler database generally needs to reflect the actual target, defines, generated headers and include directories. CMake can emit `compile_commands.json` using `CMAKE_EXPORT_COMPILE_COMMANDS`; clangd uses the compile commands to parse translation units and its background index to build project-wide symbol information. This repository currently consumes a normalized compiler/LSP JSON export; it does not start clangd or export its index automatically. Keep the exporter and index version in the producer field and pin the same source revision.

Runtime traces must be captured only with owner approval, from sanitized test/pilot workloads, with the period, sampling policy and known instrumentation gaps recorded. Do not import credentials, user identifiers, production payloads or raw sensitive SQL values.

## Deterministic relationship candidates

The local pass currently recognizes:
- SQL table references and common C/C++ literal file/queue API usage.
- CMake `FetchContent_Declare` / `find_package`, vcpkg dependencies and Git submodules.
- COBOL program/call/paragraph/copybook/file/embedded-SQL/CICS queue candidates, 88-level/data declaration/branch/action rule candidates.
- JCL JOB/EXEC/DD DSN and basic DISP read/write intent; a narrow set of schedule configuration patterns.

These patterns are not language front-ends. They cannot resolve dynamic dispatch, macros, C++ templates in the same way as the compiler, injected resource names, stored procedure internals, expanded JCL PROCs, scheduler calendars, copybook replacement, COBOL data-flow or business rule truth. The COBOL candidate findings are low-confidence prompts for analyst review, not accepted rules. A production-grade mainframe analysis should add a maintained COBOL compiler/parser, copybook expansion with source maps, DB2/CICS/MQ/VSAM metadata and scheduler-specific adapters.

## POC choice: FlightGear

Recommended repository: [FlightGear/flightgear](https://github.com/FlightGear/flightgear), branch `next`.

Why this is a better legacy C++ POC than a modern game reimplementation:
- FlightGear development began in 1996; the project is mostly C/C++ and remains active.
- Maintainers explicitly described it in August 2025 as a codebase originally created in the late 1990s and announced that the `next` development branch had moved to C++20. This gives a genuine long-lived C++ modernization history rather than only an old product being reimplemented in a new codebase.
- The simulator provides useful subsystem and domain relationships: property/state access, flight dynamics, instrument/animation consumers, configuration, aircraft data, scenery, networking and external libraries. This is useful for testing dependency evidence and implicit shared-state coupling.
- There is a real split between core C/C++ code and data/configuration repositories/packages, so the POC can test the difference between source dependencies and runtime/data dependencies.

The historical context and current C++20 migration are described in the [FlightGear project overview](https://wiki.flightgear.org/Flightgear), its [development history](https://wiki.flightgear.org/FlightGear_history), and the [C++20 maintainer discussion](https://sourceforge.net/p/flightgear/mailman/message/59223467/). The [FlightGear site](https://www.flightgear.org/about/) describes its research, training and engineering use cases.

### POC setup

Clone a pinned revision into a disposable directory. Do not run project configure/build scripts until the source boundary and tool execution have been approved.

```bash
git clone --depth 1 --branch next https://github.com/FlightGear/flightgear.git /tmp/flightgear
npm ci
npm run init -- /tmp/flightgear
npm run shard -- /tmp/flightgear --max-files 100000 --max-depth 24 --shard-size 500 --concurrency 4
npm run semantic -- /tmp/flightgear
```

Review:
1. Inventory and shard coverage, including unsupported/generated/vendor assets.
2. CMake target/package dependencies and submodules.
3. Property-tree reads/writes and likely global-state coupling.
4. Static file/configuration edges, aircraft/scenery/data boundaries and network interfaces.
5. Compiler/LSP exports for resolved C++ definitions/references, after a compile database is produced under an approved build/configure step.
6. Runtime trace lineage from deterministic test scenarios or a controlled simulator session, with instrumentation and capture gaps recorded.

A reasonable first slice is one subsystem boundary that reads/writes a well-defined portion of the property tree and has an executable test or deterministic scenario. Do not make a whole-repository semantic completeness claim from a single subsystem.

### What this POC does and does not prove

The first pass validates the repository inventory, sharding, evidence schema, heuristics and analyst workflow. It does not, by itself, modernize FlightGear or prove performance/quality gains.

To validate modernization outcomes, select and pin a legacy baseline commit, create a bounded pilot on a separate branch, preserve the same scenario inputs and environment as far as possible, run independent verification, and compare matched before/after measurements. The `modernization-outcome-analysis` Skill defines the evidence and verdict model. For FlightGear, useful scenario classes include aircraft startup/shutdown, deterministic flight-model segments, property/state transitions, instrumentation/configuration, save/replay where supported, and network/data boundaries; define exact acceptance values with maintainers rather than guessing them.

## Modernization outcome measurement

Use `skills/capabilities/modernization-outcome-analysis/SKILL.md` after a pilot or release has independent verification evidence. Its required output is `MODERNIZATION_OUTCOME.md` plus machine-readable `MODERNIZATION_OUTCOME.json`. It separates behavioural equivalence, architecture, quality/security, performance, operations, delivery economics and business results. Hard P0/P1, data-integrity and critical-security failures cannot be averaged away by other improvements.

The Skill is currently a capability contract, not an enabled workflow task or executable CLI command. It deliberately does not mutate task state or claim automatic measurements until a separately approved runner and metric adapters exist.
