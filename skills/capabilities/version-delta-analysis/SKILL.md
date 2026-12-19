---
name: version-delta-analysis
description: Build an evidence-driven catalog of target-version breaking changes that the legacy code actually uses.
metadata:
  kind: capability
---

# Version Delta Analysis

Use this capability only for a same-stack version uplift. It is not a generic dependency-upgrade checklist.

1. Pin the source and target versions, runtime, compiler, build tools, package manager, and lockfiles. Fail closed when a version is unknown.
2. Gather authoritative release notes, migration guides, compiler diagnostics, deprecation catalogs, and API compatibility data for the pinned version pair.
3. Map each target breaking change to concrete source call sites, symbols, configuration keys, or build declarations in the repository.
4. Classify each item as used, possibly used, not used, or unknown. A framework change that the code does not use is not a migration task.
5. Record mitigation, affected modules, automated fix availability, test coverage, severity, and references for every used delta.
6. Flag when the delta implies a rewrite of most of the code; recommend transform/reimagine review rather than forcing uplift.
7. Build a dual-target test plan before touching code. Keep a pilot unit separate from the later dependency-ordered batches.

Required output: `DELTA_CATALOG.md` and structured source/version references. Never infer compatibility from a successful package install alone. Do not edit source files.
