---
name: controlled-execution
description: Future capability for applying explicitly approved migration patches in an isolated, auditable execution environment.
metadata:
  kind: capability
---

# Controlled Execution (Disabled)

This capability is intentionally disabled. Do not perform file mutations, build/install/test commands, or shell actions against a target repository.

It may be enabled only after all of the following are implemented and tested:

- Isolated worktrees/containers with verified source revision and a clean working copy; the original source remains untouched.
- Narrow path allowlists and per-command tool allowlists; no arbitrary shell or implicit network access.
- Explicit human approval for each execution batch, including command, working directory, inputs, expected side effects, network access, and credentials required.
- Secret and credential isolation; production credentials and production data are prohibited.
- CPU, memory, file, process, network, and time limits; cancellation must stop the underlying operation.
- Atomic, reviewable patch application with before/after hashes and complete audit logs.
- Independent Reviewer/Judge execution, characterization/equivalence tests, test-sensitivity canary, and acceptance traceability.
- Rollback procedure tested against the exact batch and data migration plan.
- CI coverage for allowlist enforcement, path traversal, symlink escape, command injection, hostile repository content, timeout/cancellation, partial failure, and cleanup.

A plan approval alone is not execution permission. Execution must fail closed on a missing prerequisite, changed source revision, dirty worktree, missing evidence, denied tool, or unavailable reviewer.
