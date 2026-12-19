---
name: entity-graph
description: Build a provenance-preserving entity and relation graph from deterministic repository and AST facts.
metadata:
  kind: capability
---

# Entity and Relation Graph

Build a versioned directed graph using deterministic code.

- Entities: repository files, AST declarations, external packages, and unresolved syntactic references.
- Relations: contains, imports, depends_on, and calls.
- Every AST-backed entity and relation carries source path and line evidence where available.
- Use deterministic IDs and alias indexes for qualified / unqualified symbol names. Never merge symbols solely because their short names match.
- Unresolved relative imports and calls remain explicit unresolved references; never invent a target.
- Keep provenance and confidence on every node/edge.
- Semantic entity resolution, business-domain concepts, and richer profiles may be proposed later by an LLM, but must remain a separate enrichment layer and must not overwrite AST facts.
- Persist the graph as `entities.json`.
