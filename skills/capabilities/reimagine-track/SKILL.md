---
name: reimagine-track
description: Reimagine a legacy system from recovered specifications and an independently critiqued target architecture.
metadata:
  kind: capability
---

# Reimagine Track

1. Mine the accepted intent, preflight answers, assessments, reviewed business rules, data objects, integrations, and module topology into an explicit system specification.
2. Resolve conflicts with domain owners. Keep unknown behaviour visible; do not turn a plausible feature into a requirement.
3. Draft an AI-native specification and target architecture, including service boundaries, contracts, data ownership, observability, security, deployment, failure modes, and migration/coexistence strategy.
4. Run an independent architecture critic against the proposal. Require explicit treatment of data consistency, operability, security, cost, coupling, reversibility, and hidden requirements.
5. Stop for a human checkpoint. No scaffold or parallel implementation begins before target specification and architecture are approved.
6. Scaffold bounded services/contracts from the approved architecture. Create an explicit knowledge handoff so independent implementation agents share the same domain language, source citations, decisions, and non-goals.
7. Preserve traceability from each requirement/rule to service, contract, test, and verification evidence.

Required output: AI_NATIVE_SPEC.md, REIMAGINED_ARCHITECTURE.md, architecture critique, decision records, and service-level knowledge handoff. Scaffolding is not proof of behavioural equivalence.
