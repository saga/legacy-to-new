import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { importBehaviorRun, compareBehaviorRun } from "../../src/modernization/behavior-baseline.js";
import { initializeArtifactLayout, readArtifact } from "../../src/storage/artifacts.js";

const fingerprint = "a".repeat(64);
function run(runId: string, output: unknown, extra: Record<string, unknown> = {}) {
  return {
    schemaVersion: 1, runId, phase: "phase-a", sourceRevision: runId,
    capturedAt: "2026-12-20T00:00:00.000Z", environment: "test-container",
    runtime: "node-26", datasetFingerprint: fingerprint, redactionVerified: true,
    cases: [{ scenarioId: "interest", caseId: "account-active", input: { account: "masked", amount: 100 },
      output, outcome: "passed", evidenceRefs: ["BUSINESS_SCENARIOS.md#interest"] }],
    ...extra,
  };
}

test("imports immutable phase baseline and detects changed behavior without exposing payloads", async () => {
  const root = await mkdtemp(join(tmpdir(), "behavior-baseline-"));
  const baselinePath = join(root, "baseline.json");
  const candidatePath = join(root, "candidate.json");
  try {
    await initializeArtifactLayout(root);
    await writeFile(baselinePath, JSON.stringify(run("legacy-r17", { interest: "10.00" })));
    await importBehaviorRun(root, "phase-a", baselinePath);
    await writeFile(candidatePath, JSON.stringify(run("renovated-r1", { interest: "9.99" })));
    const comparison = await compareBehaviorRun(root, "phase-a", candidatePath);
    assert.equal(comparison.summary.changed, 1);
    assert.equal(comparison.cases[0]?.status, "changed");
    const persisted = await readArtifact(root, "BEHAVIOR_COMPARISON_PHASE_A.json");
    assert.ok(persisted);
    assert.equal(persisted.includes("10.00"), false);
    await assert.rejects(importBehaviorRun(root, "phase-a", candidatePath), /不能覆盖既有基线/);
    await writeFile(candidatePath, JSON.stringify(run("legacy-r17", { interest: "11.00" })));
    await assert.rejects(importBehaviorRun(root, "phase-a", candidatePath), /基线不可覆盖/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("refuses incompatible dataset and duplicate scenario case keys", async () => {
  const root = await mkdtemp(join(tmpdir(), "behavior-baseline-invalid-"));
  const baselinePath = join(root, "baseline.json");
  const candidatePath = join(root, "candidate.json");
  try {
    await initializeArtifactLayout(root);
    await writeFile(baselinePath, JSON.stringify(run("legacy-r17", { ok: true })));
    await importBehaviorRun(root, "phase-a", baselinePath);
    await writeFile(candidatePath, JSON.stringify(run("new-r1", { ok: true }, {
      datasetFingerprint: "b".repeat(64),
    })));
    await assert.rejects(compareBehaviorRun(root, "phase-a", candidatePath), /数据集指纹不同/);
    const duplicate = run("bad", { ok: true });
    (duplicate.cases as unknown[]).push((duplicate.cases as unknown[])[0]);
    await writeFile(candidatePath, JSON.stringify(duplicate));
    await assert.rejects(compareBehaviorRun(root, "phase-a", candidatePath));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
