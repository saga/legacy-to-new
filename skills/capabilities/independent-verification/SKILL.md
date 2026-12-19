---
name: independent-verification
description: Independently verify modernization equivalence, test sensitivity, and module-level outcomes from fresh evidence.
metadata:
  kind: capability
---

# Independent Verification

Verification is an independent evidence pass, not a summary of the implementer's claims.

## Required checks

1. Pin the source revision, modernized revision, environment, and exact commands used. Re-run the target tests from a clean state where the required toolchain is available.
2. Map every accepted P0/P1 business rule and acceptance criterion to one or more executable tests. List unmapped rules and untested conditions explicitly.
3. Run a canary: introduce a deliberate, reversible fault in an isolated test copy and prove the relevant test fails. Remove the fault and prove the clean test passes. Never introduce the canary into the user's source tree.
4. For transform tracks, run legacy and modernized implementations against the same controlled inputs and compare outputs. Use explicit, domain-approved tolerances; never hide material differences with loose tolerances.
5. Exercise fresh, previously unused boundary cases in addition to recorded baseline examples. Record how cases were selected and avoid leaking expected outputs into the comparison harness.
6. Recompute all verdicts from current evidence. Stale test runs, earlier passes, and unverified summaries do not count.
7. Assign one verdict per module: pass, pass-with-approved-difference, fail, blocked, or not-applicable. Each verdict links to command logs, inputs, outputs, diffs, and reviewer sign-off.
8. Produce a proof pack that another engineer can reproduce without relying on this agent's conversation.

Required output: `VERIFICATION.md`, `VERIFICATION.json`, per-module evidence, test-to-rule traceability, canary results, fresh-case results, and explicit human acceptance of any difference. A model must never self-approve its own implementation.
