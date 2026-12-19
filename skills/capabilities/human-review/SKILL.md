---
name: human-review
description: Record explicit human approval for an assessment or migration plan.
metadata:
  kind: capability
---

# Human Review

A reviewer must read the complete artifact and verify:
- evidence paths resolve and important claims are supported;
- assumptions, unknowns, and business-owner questions are explicit;
- scope, risks, acceptance checks, and rollback criteria are appropriate;
- no task claims a test, build, migration, or deployment was performed without evidence.

The reviewer must explicitly run the matching `approve` command. A generated document or a successful model call does not constitute approval.
