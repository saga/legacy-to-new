---
name: repository-discovery
description: Perform a bounded deterministic inventory of a legacy repository without executing project code.
metadata:
  kind: capability
---

# Repository Discovery

Use local code only.

1. Pin the target root and capture a stable inventory of source/configuration files and build manifests.
2. Exclude generated trees, dependency trees, VCS internals, credentials, secret files, and oversized inputs.
3. Identify languages, manifests, build systems, and likely entry points from deterministic filename rules.
4. Do not run package scripts, compilers, build tools, install hooks, deployment commands, or unknown binaries.
5. Preserve relative paths and record truncation. This phase does not claim AST, call graph, business rule, or data-flow analysis.
6. Persist the full bounded result as `discovery.json`.
