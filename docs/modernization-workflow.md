# Legacy Modernization Workflow

## 1. Workflow Skills are the product process

The authoritative process lives under `skills/`:

- `skills/workflows/legacy-modernization/SKILL.md` is the workflow Skill. Its YAML metadata declares stage order, dependencies, execution mode, required checks, and disabled stages.
- `skills/capabilities/*/SKILL.md` provide the capability instructions used by each step.
- The CLI is the deterministic workflow runner: it validates Skill metadata, creates task state from workflow steps, enforces dependencies, loads the relevant capability Skill, and records evidence.
- SDK providers are only text-generation runtimes. They do not own the workflow, approvals, task state, or artifact lifecycle.

Do not encode product policy only as hard-coded prompt strings. Modify the relevant Skill and its tests when changing workflow behavior. Keep deterministic orchestration in TypeScript.

## 2. Working folder is the control plane

Each target repository gets a local `.legacy-modernization/` working folder. It is ignored by Git and stores one engagement's source evidence and progress.

| File | Responsibility |
|---|---|
| `context.json` | Global control record: workspace ID, target root, workflow Skill/version, current stage, status, artifact registry, timestamps. |
| `tasks.json` | Workflow task graph: dependencies, status, required checks, completion timestamps, evidence paths, and notes. |
| `discovery.json` | Bounded source/configuration inventory, language counts, manifests, build systems, entry points. |
| `ast.json` | Parser identity, AST-derived declarations/imports/calls, line ranges, syntax diagnostics, unsupported languages. |
| `entities.json` | Versioned graph: entities, typed relations, aliases, evidence provenance, confidence and graph statistics. |
| `assessment.md` | LLM semantic assessment; only created after static evidence stages. |
| `migration-plan.md` | LLM migration proposal; only created after human approval of the assessment. |

The checked-in starter examples live in `templates/working-folder/`. Runtime JSON receives real paths, UUIDs, timestamps, and the active workflow step list.

### Task completion semantics

A task is `done` only when every required check is `done` and every dependency task is `done`. A check records the evidence path(s) and completion timestamp. An LLM response or document write does not imply human approval. Human review is represented by separate tasks and explicit CLI commands.

## 3. Deterministic discovery and AST before any LLM

The discovery path always runs in this order:

1. **Repository inventory** — TypeScript file walking and manifest rules identify source/configuration files, exclude generated/dependency/secret files, and record truncation.
2. **Static AST parsing** — no LLM, network, package scripts, compiler builds, or execution of target source code.
   - TypeScript / JavaScript / TSX / JSX: TypeScript Compiler API from the `typescript` runtime dependency (npm alias to `@typescript/typescript6`).
   - Python: Python standard-library `ast` module invoked as a bounded local subprocess.
   - Other extensions are recorded as unsupported until an explicit tree-sitter grammar/parser adapter is installed and tested. The workflow must not pretend these files were parsed.
   - The project retains TypeScript 7's native `tsc` executable via the `@typescript/native` alias for build and typecheck; TypeScript 6 compatibility API is imported only for AST traversal. This follows the official TypeScript 7 side-by-side migration guidance.
3. **Entity graph** — deterministic construction from file inventory and AST facts. Initial entity types include files, declarations, packages, and unresolved syntactic references. Relations include `contains`, `imports`, `depends_on`, and `calls`.
4. **Semantic assessment** — only now can the configured provider be invoked. It receives compact AST/graph summaries plus bounded, redacted source excerpts.

The parser is read-only. It never runs old build scripts, tests, install hooks, binaries, or deploy commands. Syntax errors, parser failures, and unsupported extensions remain explicit in `ast.json`.

### Entity graph design

The graph follows the entities-as-nodes and typed-relations-as-edges pattern in Anthropic's [Knowledge graph construction with Claude](https://platform.claude.com/cookbook/capabilities-knowledge-graph-guide). That Cookbook demonstrates model-assisted entity extraction and entity resolution across unstructured text. This project's first graph layer intentionally differs: repository files, declarations, import edges, and syntactic call sites are grounded in parsers and path/line evidence, so a model does not invent source-code structure.

Short names are aliases, not identity keys: two classes named `Service` in different modules remain distinct entities. Ambiguous/unresolved imports and call targets remain explicit. Future semantic enrichment may suggest business entities, canonical aliases, or relation summaries, but it must be stored as a separate attributed layer and must not overwrite deterministic AST facts.

## 4. Which work uses code and which uses an LLM

| Work | Preferred implementation |
|---|---|
| File walking, exclusions, manifests, language/build detection | TypeScript |
| Syntax parsing for JS/TS | TypeScript Compiler API |
| Syntax parsing for Python | Python `ast` |
| Other languages | Dedicated conventional AST or tree-sitter grammar adapter |
| Stable IDs, aliases, import resolution, relation graph assembly | TypeScript |
| Task dependency checks, progress, required checks, approval gates | TypeScript |
| Path validation, redaction, JSON schema checks, artifact writes | TypeScript |
| Mechanical transformations | AST-based codemod / formatter / deterministic script |
| Ambiguous business semantics, conflicting documentation, migration option analysis | LLM with evidence and human review |
| Approval, production parity, high-impact architecture choices | Human owner / independent test evidence |

The default rule is to use code whenever behavior can be expressed as deterministic logic. JS/TS is preferred for the orchestration and repo tools; Python is used for its built-in AST parser and may host specialized analysis scripts. An LLM is not a replacement for a parser, test runner, graph builder, rules engine, or approval state machine.

## 5. Workflow stages and CLI

```bash
# Initialize the working-folder structure
npx tsx src/cli.ts init /path/to/legacy-repository

# Inventory -> AST -> entity graph. This does not invoke an LLM.
npx tsx src/cli.ts discover /path/to/legacy-repository

# Semantic assessment, after the static stages
AI_PROVIDER=copilot npx tsx src/cli.ts assess /path/to/legacy-repository
# Review assessment.md before recording approval
npx tsx src/cli.ts approve assessment /path/to/legacy-repository

# Planning is blocked until assessment approval
npx tsx src/cli.ts plan /path/to/legacy-repository
npx tsx src/cli.ts approve plan /path/to/legacy-repository

# Inspect current progress / checkboxes
npx tsx src/cli.ts status /path/to/legacy-repository
```

The CLI automatically initializes the working folder when `discover` is the first command. Provider/model/timeout flags remain available for `assess` and `plan`.

## 6. Future controlled execution (disabled)

The `controlled-execution` step is explicitly disabled in the workflow Skill. It must not be activated until isolated worktrees/containers, file and tool allowlists, approval enforcement, credential isolation, network/resource limits, cancellation and cleanup, audit artifacts, independent Reviewer/Judge execution, repeatable parity tests, and rollback are implemented and tested.

A successful assessment or plan is not evidence that a business application has been migrated. The target application's source repository, pinned revision, baseline, owners, business invariants, and acceptance evidence are required before actual migration work.
