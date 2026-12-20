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
  chunkAdvisorInputs,
  workerModelForProfile,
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


test("Advisor 分块保留全部输入并遵守 item 和 batch 字符预算", () => {
  const content = Array.from({ length: 80 }, (_item, index) =>
    "line-" + String(index).padStart(3, "0") + "-business-evidence").join("\n") + "\n";
  const batches = chunkAdvisorInputs([{ path: "BUSINESS_FUNCTIONS.json", content }], 100, 32);
  const chunks = batches.flat();
  assert.ok(batches.length > 1);
  assert.ok(chunks.every((item) => item.content.length <= 32));
  assert.ok(batches.every((batch) => batch.reduce((sum, item) => sum + item.content.length, 0) <= 100));
  assert.equal(chunks.map((item) => item.content).join(""), content);
  assert.ok(chunks.some((item) => item.path.includes("#part-")));
});


test("Advisor 可按角色选择不同 worker model，未配置角色回退到全局模型", () => {
  const previousArchitect = process.env.ADVISOR_WORKER_MODEL_ARCHITECT;
  const previousSecurity = process.env.ADVISOR_WORKER_MODEL_SECURITY;
  try {
    process.env.ADVISOR_WORKER_MODEL_ARCHITECT = "architect-model";
    delete process.env.ADVISOR_WORKER_MODEL_SECURITY;
    assert.equal(workerModelForProfile("architect", "default-model"), "architect-model");
    assert.equal(workerModelForProfile("security", "default-model"), "default-model");
    assert.equal(workerModelForProfile("critical-reviewer", "default-model"), "default-model");
  } finally {
    if (previousArchitect === undefined) delete process.env.ADVISOR_WORKER_MODEL_ARCHITECT;
    else process.env.ADVISOR_WORKER_MODEL_ARCHITECT = previousArchitect;
    if (previousSecurity === undefined) delete process.env.ADVISOR_WORKER_MODEL_SECURITY;
    else process.env.ADVISOR_WORKER_MODEL_SECURITY = previousSecurity;
  }
});

test("Advisor 对 HTTP 429 执行有限重试，并记录请求模型与服务端实际模型", async () => {
  const root = await mkdtemp(join(tmpdir(), "legacy-advisor-retry-"));
  const envKeys = [
    "ADVISOR_REVIEW_MODE", "ADVISOR_SERVICE_URL", "ADVISOR_SERVICE_TOKEN",
    "ADVISOR_WORKER_MODEL", "ADVISOR_WORKER_MODEL_DOMAIN",
    "ADVISOR_WORKER_MODEL_ARCHITECT", "ADVISOR_WORKER_MODEL_CRITICAL_REVIEWER",
    "ADVISOR_REVIEW_TIMEOUT_MS", "ADVISOR_REVIEW_MAX_CHUNKS",
  ] as const;
  const previous = Object.fromEntries(envKeys.map((key) => [key, process.env[key]]));
  const originalFetch = globalThis.fetch;
  const attempts = new Map<string, number>();
  try {
    await initializeArtifactLayout(root);
    for (const [key, value] of Object.entries({
      ADVISOR_REVIEW_MODE: "required",
      ADVISOR_SERVICE_URL: "http://127.0.0.1:43123",
      ADVISOR_SERVICE_TOKEN: "test-token",
      ADVISOR_WORKER_MODEL: "fallback-model",
      ADVISOR_WORKER_MODEL_DOMAIN: "domain-review-model",
      ADVISOR_WORKER_MODEL_ARCHITECT: "architect-review-model",
      ADVISOR_WORKER_MODEL_CRITICAL_REVIEWER: "challenger-review-model",
      ADVISOR_REVIEW_TIMEOUT_MS: "1000",
      ADVISOR_REVIEW_MAX_CHUNKS: "10",
    })) process.env[key] = value;
    globalThis.fetch = async (_input, init) => {
      const body = JSON.parse(String(init?.body)) as { profile: string; workerModel: string };
      const attempt = (attempts.get(body.profile) ?? 0) + 1;
      attempts.set(body.profile, attempt);
      if (attempt === 1) {
        return new Response(JSON.stringify({ error: "rate limited" }), {
          status: 429, headers: { "retry-after": "0.001", "content-type": "application/json" },
        });
      }
      return new Response(JSON.stringify({
        status: "completed",
        model: "actual-" + body.profile,
        response: {
          recommendation: "accept",
          executiveSummary: "Reviewed the submitted evidence.",
          findings: [],
          unresolvedQuestions: [],
          confidence: 0.95,
        },
      }), { status: 200, headers: { "content-type": "application/json" } });
    };
    const record = await runAdvisorMultiEyesReview(
      root, "workspace-advisor-retry", "business", "fallback-model",
      [{ path: ".legacy-modernization/INPUT.md", content: "Review this business evidence." }],
    );
    assert.equal(record.status, "completed");
    assert.equal(record.decisionRequired, false);
    assert.deepEqual(record.requestedWorkerModels, {
      domain: "domain-review-model",
      architect: "architect-review-model",
      "critical-reviewer": "challenger-review-model",
    });
    assert.deepEqual(record.actualWorkerModels, {
      domain: ["actual-domain"],
      architect: ["actual-architect"],
      "critical-reviewer": ["actual-critical-reviewer"],
    });
    assert.deepEqual(Object.fromEntries(attempts), {
      domain: 2, architect: 2, "critical-reviewer": 2,
    });
  } finally {
    globalThis.fetch = originalFetch;
    for (const key of envKeys) {
      const value = previous[key];
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await rm(root, { recursive: true, force: true });
  }
});

test("Advisor 达到批次数硬上限时保留人工决策门禁并记录未提交批次", async () => {
  const root = await mkdtemp(join(tmpdir(), "legacy-advisor-budget-"));
  const envKeys = [
    "ADVISOR_REVIEW_MODE", "ADVISOR_SERVICE_URL", "ADVISOR_SERVICE_TOKEN",
    "ADVISOR_WORKER_MODEL", "ADVISOR_REVIEW_TIMEOUT_MS", "ADVISOR_REVIEW_MAX_CHUNKS",
  ] as const;
  const previous = Object.fromEntries(envKeys.map((key) => [key, process.env[key]]));
  const originalFetch = globalThis.fetch;
  try {
    await initializeArtifactLayout(root);
    process.env.ADVISOR_REVIEW_MODE = "auto";
    process.env.ADVISOR_SERVICE_URL = "http://127.0.0.1:43123";
    process.env.ADVISOR_SERVICE_TOKEN = "test-token";
    process.env.ADVISOR_WORKER_MODEL = "fallback-model";
    process.env.ADVISOR_REVIEW_TIMEOUT_MS = "1000";
    process.env.ADVISOR_REVIEW_MAX_CHUNKS = "1";
    globalThis.fetch = async () => new Response(JSON.stringify({
      status: "completed",
      model: "actual-review-model",
      response: {
        recommendation: "accept",
        executiveSummary: "Reviewed this batch only.",
        findings: [],
        unresolvedQuestions: [],
        confidence: 0.9,
      },
    }), { status: 200, headers: { "content-type": "application/json" } });
    const content = "evidence-line\n".repeat(4_500);
    const record = await runAdvisorMultiEyesReview(
      root, "workspace-advisor-budget", "business", "fallback-model",
      [{ path: ".legacy-modernization/LARGE.md", content }],
    );
    assert.equal(record.contextTruncated, true);
    assert.equal(record.contextChunks.total, 2);
    assert.equal(record.contextChunks.submitted, 1);
    assert.equal(record.decisionRequired, true);
    assert.ok(record.decisionReasons.some((reason) => reason.includes("上下文受到字符预算限制")));
  } finally {
    globalThis.fetch = originalFetch;
    for (const key of envKeys) {
      const value = previous[key];
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await rm(root, { recursive: true, force: true });
  }
});
