---
name: workspace-bootstrap
description: Initialize the private, versioned engagement workspace and its decision/evidence structure.
metadata:
  kind: capability
---

# Workspace Bootstrap

Create `.legacy-modernization/` under the target repository. It is the control plane for one modernization engagement.

## Required control files

- `context.json`: schema-versioned engagement record, source path/revision/access boundary, modernization intent/track, preflight and baseline status, workflow version, current task, and artifact registry.
- `tasks.json`: tasks loaded from the authoritative Workflow Skill; dependencies, enabled state, required checks, evidence, timestamps, and notes.
- `INTENT.md`: human-readable problem statement, desired outcomes, constraints, non-goals, and initial track preference.
- `PREFLIGHT.md`: human answers for scope, environment, custom toolchain, source revision, previous attempts, owner, and prohibited actions. Unanswered values remain explicit.
- `entities.json`: initially empty versioned deterministic graph.

## Evidence layout

Create dedicated directories for baseline snapshots; inventory/AST/topology/rules/build/tests/verification/security evidence; sharded rule extraction; equivalence canaries and fresh cases; logs; cache; and scratch data.

All paths and writes are local. Create the workspace and subdirectories with owner-only permissions where supported. Write individual artifacts atomically with restrictive file permissions. The workspace must be ignored by Git; never commit engagement contents, credentials, secret-bearing source snapshots, or raw production data.

Do not copy the user's source tree during bootstrap. Record its path as read-only. A future isolated copy or worktree requires a separate approved execution design.
