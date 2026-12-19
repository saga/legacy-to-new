---
name: modernization-baseline
description: Capture a reproducible, revision-pinned baseline for the unmodified legacy system.
metadata:
  kind: capability
---

# Modernization Baseline

1. Confirm PREFLIGHT.md and the approved plan allow the proposed command. Never infer permission from an available shell or tool.
2. Pin source commit, dirty-state status, runtime/toolchain versions, package manager, lockfiles, environment variables by name (not secret value), OS/container image, locale, time zone, and relevant feature flags.
3. Before running any build, install, or test command, display the exact command, working directory, expected side effects, and required network/credential access for human approval.
4. Execute only approved commands in an isolated working copy with redacted logs and bounded time/resource budgets. Never execute against production or use production credentials.
5. Capture build and test outcomes separately. Record skipped, flaky, quarantined, and unavailable tests; do not convert skipped into passed.
6. Preserve raw command logs, exit status, timestamps, and input/output fixtures. Hash evidence files and record the hashes.
7. A baseline is valid only for its pinned source revision and environment. Any relevant change invalidates dependent baseline and verification artifacts.

Required output: BASELINE.md plus raw logs and evidence manifest. This capability is currently disabled in the workflow until command approval and isolation are implemented.
