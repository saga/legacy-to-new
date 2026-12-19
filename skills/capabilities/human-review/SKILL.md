---
name: human-review
description: Record explicit human approval for preflight boundaries, assessments, business-rule decisions, and modernization plans.
metadata:
  kind: capability
---

# Human Review

The reviewer, not the model, owns the decision. Read the complete artifact and supporting evidence before approving.

## Preflight review

For PREFLIGHT.md, confirm that the human has answered the repository boundary (whole system or slice), included/excluded paths, build/test environment, custom tooling, prior attempts, source revision, named owner, and off-limits data/actions. Unanswered fields must remain a blocker. Confirm discovery was read-only and no build, install, test, or legacy command was executed without explicit authorization.

## Assessment and plan review

Verify:
- source facts have resolvable path/line evidence;
- assumptions, unknowns, conflicts, and owner questions are explicit;
- stack fingerprint, dependency graph, scope, risks, and readiness claims match evidence;
- the selected track (uplift, transform, reimagine, rehost/replace, or investigate) is justified and alternatives are compared;
- pilot boundaries, prerequisites, acceptance criteria, rollback, owners, and reviewer are specific;
- no task claims a build, test, migration, or deployment occurred without raw evidence.

## Business rule review

For each rule, record confirmed, rejected, duplicate, or unresolved. Check Given/When/Then cases, source citations, edge conditions, affected data objects, priority, and test coverage. A rule is not accepted merely because an agent extracted it.

## Approval contract

Approval is recorded only by the matching CLI command. A generated document, model response, or edited tasks.json does not constitute human approval. Keep a short decision note and reviewer identity/role without storing personal secrets.
