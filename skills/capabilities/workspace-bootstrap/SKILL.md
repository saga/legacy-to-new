---
name: workspace-bootstrap
description: Create and maintain the deterministic working folder used to control one modernization engagement.
metadata:
  kind: capability
---

# Workspace Bootstrap

Create or resume the working folder under `.legacy-modernization/`.

- `context.json` is the single control record: target root, workflow skill/version, stage, status, artifact paths, and timestamps.
- `tasks.json` is the executable progress checklist. Each task has dependencies, status, required checks, evidence, and timestamps.
- `entities.json` starts as an empty versioned directed knowledge graph.
- Writes must be atomic and permission-restricted. Never commit working-folder output with application credentials or source secrets.
- A task can become done only after all required checks and prerequisite tasks are done.
