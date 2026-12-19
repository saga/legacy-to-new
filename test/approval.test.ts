import assert from "node:assert/strict";
import test from "node:test";
import { findApprovedArtifactDigest } from "../src/workspace/store.js";

test("审批摘要必须与被检查的工件路径完全绑定", () => {
  const assessment = "a".repeat(64);
  const plan = "b".repeat(64);
  const evidence = [
    ".legacy-modernization/MODERNIZATION_BRIEF.md sha256:" + plan + "；已完成审阅。",
    ".legacy-modernization/ASSESSMENT.md sha256:" + assessment + "；已完成审阅。",
  ];
  assert.equal(findApprovedArtifactDigest(evidence, "ASSESSMENT.md"), assessment);
  assert.equal(findApprovedArtifactDigest(evidence, "MODERNIZATION_BRIEF.md"), plan);
  assert.equal(findApprovedArtifactDigest(evidence, "PREFLIGHT.md"), undefined);
  assert.equal(findApprovedArtifactDigest([
    ".legacy-modernization/ASSESSMENT.md.backup sha256:" + plan,
  ], "ASSESSMENT.md"), undefined);
});
