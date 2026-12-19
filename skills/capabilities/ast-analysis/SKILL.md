---
name: ast-analysis
description: Parse supported source files with local language parsers before any LLM stage.
metadata:
  kind: capability
---

# Static AST Analysis (No LLM)

Parse source syntax locally. Never execute the target application.

- TypeScript / JavaScript / TSX / JSX: TypeScript Compiler API.
- Python: Python standard-library `ast` module via a bounded local subprocess.
- Other languages: record them in `unsupportedExtensions` until an explicit tree-sitter grammar/parser is installed and tested.
- Collect declarations (functions, classes, interfaces, types, enums, variables), import declarations, syntactic call sites, line ranges, parser identity, parse diagnostics, and parser failures.
- Do not infer business semantics or claim unresolved call targets are resolved.
- Do not silently turn syntax errors into successful parses.
- Persist `ast.json`; this stage must complete before any provider can be invoked.
