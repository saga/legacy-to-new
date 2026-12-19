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
6. For large estates, record a scale profile: repository/submodule count, approximate LOC and counting method when available, source-file counts, language composition, top-level modules, build units, owners, criticality, and first-party/generated/vendor/test/config/schema classifications.
7. Define and review a coverage ledger. Every excluded/generated/vendor/oversized/unsupported area must have a path pattern and reason; do not silently drop a source tree because it is noisy.
8. Identify natural shard boundaries from packages, deployable units, CODEOWNERS, business capabilities, data ownership, transaction/job families, and integration seams. Do not split by equal line count alone.
9. Record repositories or external artefacts not scanned (database schemas, jobs, queues, file layouts, runtime traces) as explicit evidence gaps.
10. Persist the bounded result as discovery.json. Inventory completion means only that the configured scan completed; it does not mean the whole system was covered if limits or exclusions apply.
