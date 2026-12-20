import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { initializeArtifactLayout, writeArtifact } from "../src/storage/artifacts.js";
import {
  assertAdvisorReviewDisposition,
  runAdvisorMultiEyesReview,
  recordAdvisorReviewDisposition,
} from "../src/modernization/advisor-review.js";

test("Advisor disabled mode requires explicit human disposition and enforces input freshness", async () => {
  const root = await mkdtemp(join(tmpdir(), "legacy-advisor-review-"));
  const previousMode = process.env.ADVISOR_REVIEW_MODE;
  try {
    process.env.ADVISOR_REVIEW_MODE = "off";
    await initializeArtifactLayout(root);
    await writeArtifact(root, "INPUT.md", "Current review input.");
    const report = await runAdvisorMultiEyesReview(
      root,
      "workspace-test",
      "business",
      "test-worker-model",
      [{ path: ".legacy-modernization/INPUT.md", content: "Current review input." }],
    );
    assert.equal(report.status, "disabled");
    assert.equal(report.decisionRequired, true);
    await assert.rejects(assertAdvisorReviewDisposition(root, "business"), /必须先执行 approve advisor/);
    await recordAdvisorReviewDisposition(root, "business", "architect",
      "Advisor was disabled explicitly in this test; the exception is documented.");
    await assertAdvisorReviewDisposition(root, "business");

    await writeArtifact(root, "INPUT.md", "Changed review input.");
    await assert.rejects(assertAdvisorReviewDisposition(root, "business"), /输入已变化/);
  } finally {
    if (previousMode === undefined) delete process.env.ADVISOR_REVIEW_MODE;
    else process.env.ADVISOR_REVIEW_MODE = previousMode;
    await rm(root, { recursive: true, force: true });
  }
});
