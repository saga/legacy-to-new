---
name: migration-planning
description: Convert an approved assessment into bounded migration work packages and verification gates.
metadata:
  kind: capability
---

# Migration Planning

Only run after a human has explicitly approved `assessment.md`.

Create a staged plan with:
- scope and non-goals;
- readiness gate and baseline evidence;
- source-backed dependency DAG and unknown dependencies;
- migration rules / exceptions and deterministic codemod opportunities;
- small work packages with bounded file / symbol scope, prerequisites, risk, owner, acceptance checks, and rollback;
- parity judge, test impact, static checks, contract / integration / end-to-end validation;
- independent reviewer and evidence requirements;
- explicit human approval gates, rollout batches, canary criteria, and exit criteria.

Prefer code / AST / codemods for mechanical transformations. Use LLMs only when interpretation or ambiguous design trade-offs are required. This plan is a proposal, not an execution authorization.
