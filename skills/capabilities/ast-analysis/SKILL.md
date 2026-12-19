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
- Persist `ast.json`; this stage must complete before any provider can be invoked.
