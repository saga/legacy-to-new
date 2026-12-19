---
name: modernization-outcome-analysis
description: Measure the verified effect of a modernization against a reproducible legacy baseline and business-approved acceptance criteria.
metadata:
  kind: capability
---

# Modernization Outcome Analysis

## Purpose

Evaluate whether a completed modernization delivered its intended outcomes, where it improved or regressed, and what evidence supports the conclusion. This is a retrospective analysis of observed change, not a project-status summary or an implementation self-review.

The analysis is read-only. Do not modify either source revision, run production experiments, or invent missing baseline measurements.

## Required inputs and entry gate

Pin and record:

- Legacy source commit, modernized source commit, dirty state, target platform, build/toolchain versions, configuration, and deployment topology.
- Human-approved intent, selected modernization track, scope, success criteria, and non-goals.
- Reproducible legacy baseline and modernized measurements with exact commands, environment, dataset/fixture identifiers, timestamps, and raw output references.
- Accepted business rules and their owner-review status.
- Independent verification output, including test-to-rule traceability, clean reruns, canary sensitivity, fresh boundary cases, side-effect comparison, and approved differences.
- Operational evidence where applicable: sanitized telemetry, incident/change records, job histories, resource use, and service-level measurements.

If the legacy baseline and modernized measurement are not comparable, mark the affected metric **inconclusive**. Never substitute missing values with zero, infer a baseline from memory, or compare different workloads without an explicit normalization method.

## Analysis procedure

1. **Restate the intended outcome.** Translate INTENT.md and approved plan goals into measurable hypotheses. Separate mandatory constraints from hoped-for benefits.
2. **Validate comparability.** Check source revision, input fixtures, workload shape, environment, hardware/runtime versions, sampling, warm-up, test setup, and measurement period. Document every difference and its likely direction of bias.
3. **Recompute verification gates.** Reconcile accepted P0/P1 rules, security/data-integrity gates, canary sensitivity, fresh test cases, and approved differences. A failed hard gate cannot be offset by good performance or cost metrics.
4. **Calculate before/after deltas.** For each metric, provide baseline, modernized value, unit, absolute delta, relative delta where meaningful, sample size, distribution (not just mean), source, calculation, uncertainty, and owner.
5. **Assess outcomes by dimension.** Use only measured results and state confidence:
   - Behaviour and business correctness: accepted rules passing, output/side-effect parity, defect escapes, reconciliation differences, data integrity.
   - Maintainability and architecture: coupling/dependency hot spots, change lead time, cycle time for bounded changes, module ownership, change failure rate, documented boundary quality.
   - Quality and security: reproducible defects, static-analysis severity, vulnerability exposure/remediation, memory/undefined behaviour where relevant, test sensitivity and flaky-test rate.
   - Performance and capacity: latency percentiles, throughput, CPU/memory/storage, startup time, batch duration, queue lag and saturation under matched workloads.
   - Reliability and operations: availability, incident frequency/severity, recovery time, rollback success, restart/retry correctness, operational toil and alert quality.
   - Delivery and economics: elapsed lead time, engineering effort, CI duration, deployment frequency, infrastructure/licensing cost, migration/run/dual-run costs and projected TCO.
   - Business/product outcomes: user task completion, adoption, support burden, feature delivery, compliance or revenue outcomes only where measured and causally interpretable.
6. **Compare against track-specific intent.**
   - Uplift: runtime/platform compatibility, reduced unsupported dependencies, security/support posture, deployment and operational parity.
   - Transform: module-level old/new equivalence, reduced coupling at the seam, lower change blast radius and independent reversibility.
   - Reimagine: owner-approved rule coverage, product capability, fit to new business needs, architecture constraints, and migration of retained data/contracts.
   - Rehost/replace: interface/data reconciliation, coexistence stability, cutover/rollback, operational readiness, and total cost of ownership.
7. **Challenge causality and selection bias.** Identify simultaneous product, infrastructure, team, data, traffic, and operational changes. Do not attribute every before/after difference to modernization. Prefer matched tests, controlled pilots, phased rollouts, or difference-in-differences only when a defensible comparison group and assumptions exist.
8. **Make decisions explicit.** For every metric choose: improved, unchanged, regressed, inconclusive, or not applicable. Give evidence and confidence. List open risks, deferred benefits, and follow-up measurements with owners and dates.
9. **Independent review.** A reviewer who did not implement the change checks metric definitions, raw evidence, calculations, test coverage, caveats, and hard-gate verdicts. Business owners accept any behavioural differences.

## Hard gates — never average these away

Any unresolved P0/P1 behaviour regression, data-integrity issue, critical security exposure, loss of auditability, unsafe failure/restart behaviour, or failed mandatory business invariant means the overall result cannot be labelled successful. Mark the result blocked or regressed and state the remediation/rollback decision. A weighted score must not conceal a hard-gate failure.

## Metrics and scoring discipline

Use a metric register with: ID, dimension, definition, baseline value, modernized value, unit, absolute delta, relative delta, sample/period, method, evidence URI, source revisions, uncertainty, owner, verdict, and caveat.

Do not use raw LOC reduction, number of files changed, test count, LLM confidence, generated-code volume, or agent token cost as standalone proof of value. These can be context metrics only. Do not combine unrelated metrics into one score unless weights, normalization, missing-data treatment, and stakeholder rationale are documented. Show raw measurements beside any composite index and sensitivity-test the weights.

For cost/ROI, show one-time migration cost, dual-run/support cost, recurring infrastructure/licensing/operations cost, expected benefit, time horizon, discount or inflation assumptions where used, payback period, and at least a best/base/worst sensitivity view. Label forecasts as forecasts rather than realised benefits.

## Required outputs

Produce both:

- `MODERNIZATION_OUTCOME.md`: executive verdict; scope and revisions; comparability; evidence/coverage; hard gates; dimension scorecard; metric register and calculations; track-specific goal attainment; regressions/approved differences; economic analysis; causality caveats; residual risks; next measurement and owner.
- `MODERNIZATION_OUTCOME.json`: machine-readable revisions, metric records, verdicts, gate outcomes, evidence references, confidence, assumptions, and reviewer acceptance.

Use source path/line citations, commit IDs, raw test/telemetry evidence references, and links to the independent verification proof pack. If one of the required inputs is missing, create a gap ledger and label the affected dimension inconclusive. The agent cannot approve its own result; final acceptance belongs to system and business owners.
