---
name: ast-analysis
description: Parse supported source files with local language parsers before any LLM stage.
metadata:
  kind: capability
---

# Static AST Analysis (No LLM)

Parse source syntax locally. Never execute the target application.

- All supported languages: official `web-tree-sitter` WASM binding with prebuilt grammars and maintained `tags.scm` queries from `tree-sitter-wasm`.
- TypeScript / TSX: use the grammar's tag query plus standard Tree-sitter patterns for declarations and call expressions.
- Imports: locate import nodes in the syntax tree, then extract module specifiers using language-specific syntax.
- Missing grammar assets and unsupported extensions remain in `unsupportedExtensions`; do not label a file parsed unless its grammar actually parsed it.
- Collect declarations (functions, classes, interfaces, types, enums, variables), import declarations, syntactic call sites, line ranges, parser identity, parse diagnostics, and parser failures.
- Do not infer business semantics or claim unresolved call targets are resolved.
- Do not silently turn syntax errors into successful parses.
- Report candidate, analyzed, parsed, unsupported, syntax-error, parser-error, and truncated counts by language and by shard. Preserve path:line provenance.
- Never silently treat the configured file cap as full coverage. A parser pass over a prefix/sample of files is explicitly partial; downstream summaries must state the unparsed count.
- For large repositories, partition AST work by the stable shard manifest and keep per-shard output bounded. A future shard runner must use atomic checkpointing, stable source hashes, retryable per-file errors, and deterministic merge; never mark a partially parsed shard complete.
- Use compiler/LSP indexes for name/type/reference resolution where available. Tree-sitter is syntax-level evidence only: do not claim compiler-resolved call graphs, complete dynamic dispatch, reflection, macro expansion, runtime call frequency, or data lineage.
- Persist ast.json; this stage must complete before any provider can be invoked. If the scan is capped or incomplete, downstream stages may only make claims scoped to the observed files.
