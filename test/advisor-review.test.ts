import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { initializeArtifactLayout, writeArtifact, writeWorkspaceFile } from "../src/storage/artifacts.js";
import {
  assertAdvisorReviewDisposition,
  runAdvisorMultiEyesReview,
  recordAdvisorReviewDisposition,
  chunkAdvisorInputs,
  workerModelForProfile,
  loadAdvisorReviewSnapshot,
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


test("Advisor 审查输入必须与落盘 JSON 逐字节一致（含尾换行）", async () => {
  const root = await mkdtemp(join(tmpdir(), "legacy-advisor-json-"));
  const previousMode = process.env.ADVISOR_REVIEW_MODE;
  try {
    process.env.ADVISOR_REVIEW_MODE = "off";
    await initializeArtifactLayout(root);
    const artifactName = "transformation/source-ir.json";
    const text = JSON.stringify({ programName: "SEC-USER-DATA" }, null, 2) + "\n";
    await writeWorkspaceFile(root, artifactName, text);
    const inputPath = ".legacy-modernization/" + artifactName;
    const taskId = "transform-cobol-java-0123456789";
    const report = await runAdvisorMultiEyesReview(root, "workspace-test", "transform", "worker", [
      { path: inputPath, content: text },
    ], taskId);
    assert.equal(report.status, "disabled");
    await recordAdvisorReviewDisposition(root, "transform", "reviewer", "尾换行回归测试。", taskId);
    await assertAdvisorReviewDisposition(root, "transform", taskId);

    // 写盘时多/少一个换行都会改变 SHA-256，必须被判为输入失效。
    await writeWorkspaceFile(root, artifactName, text.slice(0, -1));
    await assert.rejects(assertAdvisorReviewDisposition(root, "transform", taskId), /输入已变化/);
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
      domain: 3, architect: 3, "critical-reviewer": 3,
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
    assert.equal(record.status, "partial",
      "即使已提交的批次全部成功，因硬上限未审查的证据也不能标记为 completed");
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


test("Advisor 全部源批次完成后执行跨批综合，并保留局部高风险结论", async () => {
  const root = await mkdtemp(join(tmpdir(), "legacy-advisor-cross-batch-"));
  const envKeys = [
    "ADVISOR_REVIEW_MODE", "ADVISOR_SERVICE_URL", "ADVISOR_SERVICE_TOKEN",
    "ADVISOR_WORKER_MODEL", "ADVISOR_REVIEW_TIMEOUT_MS", "ADVISOR_REVIEW_MAX_CHUNKS",
  ] as const;
  const previous = Object.fromEntries(envKeys.map((key) => [key, process.env[key]]));
  const originalFetch = globalThis.fetch;
  const calls = new Map<string, number>();
  let synthesisCalls = 0;
  let oversizedEvidenceItems = 0;
  let oversizedEvidenceBatches = 0;
  try {
    await initializeArtifactLayout(root);
    process.env.ADVISOR_REVIEW_MODE = "required";
    process.env.ADVISOR_SERVICE_URL = "http://127.0.0.1:43123";
    process.env.ADVISOR_SERVICE_TOKEN = "test-token";
    process.env.ADVISOR_WORKER_MODEL = "cross-batch-model";
    process.env.ADVISOR_REVIEW_TIMEOUT_MS = "1000";
    process.env.ADVISOR_REVIEW_MAX_CHUNKS = "20";
    globalThis.fetch = async (_input, init) => {
      const body = JSON.parse(String(init?.body)) as {
        profile: string; traceId: string; question: string;
        context: { evidence: Array<{ content: string }> };
      };
      calls.set(body.profile, (calls.get(body.profile) ?? 0) + 1);
      if (body.context.evidence.some((item) => item.content.length > 18_000)) oversizedEvidenceItems += 1;
      if (body.context.evidence.reduce((sum, item) => sum + item.content.length, 0) > 50_000) {
        oversizedEvidenceBatches += 1;
      }
      if (body.question.includes("跨批次挑战与综合")) synthesisCalls += 1;
      const isFirstEvidenceBatch = body.traceId.endsWith(":chunk-1");
      return new Response(JSON.stringify({
        status: "completed",
        model: "actual-" + body.profile,
        response: {
          recommendation: isFirstEvidenceBatch ? "reject" : "accept",
          executiveSummary: body.question.includes("跨批次挑战与综合")
            ? "跨批综合发现多个局部证据共同指向同一系统性风险。"
            : "本批证据审查完成。",
          findings: isFirstEvidenceBatch ? [{
            severity: "critical",
            issue: "关键批次发现账务状态转换缺少保护。",
            impact: "可能造成关键状态错误。",
            recommendation: "先补充完整交易证据并阻断无证据转换。",
            evidence: ["chunk-1/source.cbl:10-20"],
          }] : [],
          unresolvedQuestions: [],
          confidence: 0.92,
        },
      }), { status: 200, headers: { "content-type": "application/json" } });
    };
    const record = await runAdvisorMultiEyesReview(
      root, "workspace-cross-batch", "business", "cross-batch-model",
      [{ path: ".legacy-modernization/BUSINESS_FUNCTIONS.json", content: "accounting-evidence\n".repeat(3_500) }],
    );
    assert.equal(record.status, "completed");
    assert.equal(record.contextChunks.total, 2);
    assert.deepEqual(record.contextChunks.completedByProfile, {
      domain: 2, architect: 2, "critical-reviewer": 2,
    });
    assert.equal(record.synthesisChunks.total, 1);
    assert.deepEqual(record.synthesisChunks.completedByProfile, {
      domain: 1, architect: 1, "critical-reviewer": 1,
    });
    assert.equal(synthesisCalls, 3);
    assert.equal(oversizedEvidenceItems, 0);
    assert.equal(oversizedEvidenceBatches, 0);
    assert.deepEqual(Object.fromEntries(calls), { domain: 3, architect: 3, "critical-reviewer": 3 });
    for (const review of record.reviews) {
      assert.equal(review.result?.response?.recommendation, "reject",
        "跨批综合不能把某个源批次的 reject 降级为 accept");
      assert.ok(review.result?.response?.findings?.some((finding) =>
        finding.issue === "关键批次发现账务状态转换缺少保护。"));
      assert.ok(review.result?.response?.executiveSummary?.includes("跨批综合"));
    }
    assert.equal(record.decisionRequired, true);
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


test("transform Advisor 可以读取原输入快照重审，但拒绝已经变化的产物", async () => {
  const root = await mkdtemp(join(tmpdir(), "legacy-advisor-transform-snapshot-"));
  try {
    await initializeArtifactLayout(root);
    const taskId = "transform-cobol-java-0123456789";
    const runKey = taskId.slice("transform-".length);
    const inputPath = ".legacy-modernization/transformation/runs/" + runKey + "/spec.json";
    const snapshotPath = "transformation/runs/" + runKey + "/advisor-review-inputs.json";
    const content = JSON.stringify({ targetLanguage: "java", sourceLanguage: "cobol" }, null, 2) + "\n";
    await writeWorkspaceFile(root, "transformation/runs/" + runKey + "/spec.json", content);
    await writeWorkspaceFile(root, snapshotPath, JSON.stringify({
      schemaVersion: 1,
      taskId,
      sourceDigests: {
        [inputPath]: createHash("sha256").update(content).digest("hex"),
      },
    }, null, 2) + "\n");
    const inputs = await loadAdvisorReviewSnapshot(root, snapshotPath, taskId);
    assert.equal(inputs.length, 1);
    assert.equal(inputs[0]?.content, content);

    await writeWorkspaceFile(root, "transformation/runs/" + runKey + "/spec.json", content + "changed");
    await assert.rejects(loadAdvisorReviewSnapshot(root, snapshotPath, taskId), /输入已变化/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});


test("不同 Transform 任务的 Advisor 报告与人工处置互相隔离", async () => {
  const root = await mkdtemp(join(tmpdir(), "legacy-advisor-transform-isolation-"));
  const previousMode = process.env.ADVISOR_REVIEW_MODE;
  process.env.ADVISOR_REVIEW_MODE = "off";
  try {
    await initializeArtifactLayout(root);
    const firstTask = "transform-cobol-java-1111111111";
    const secondTask = "transform-cobol-java-2222222222";
    await writeWorkspaceFile(root, "source.txt", "immutable source");
    const inputs = [{ path: ".legacy-modernization/source.txt", content: "immutable source" }];
    const first = await runAdvisorMultiEyesReview(root, "workspace-isolation", "transform", "worker", inputs, firstTask);
    const second = await runAdvisorMultiEyesReview(root, "workspace-isolation", "transform", "worker", inputs, secondTask);
    assert.equal(first.taskId, firstTask);
    assert.equal(second.taskId, secondTask);
    await recordAdvisorReviewDisposition(root, "transform", "reviewer", "仅批准第一个任务。", firstTask);
    await assert.doesNotReject(assertAdvisorReviewDisposition(root, "transform", firstTask));
    await assert.rejects(assertAdvisorReviewDisposition(root, "transform", secondTask), /必须执行 approve advisor transform/);
  } finally {
    if (previousMode === undefined) delete process.env.ADVISOR_REVIEW_MODE;
    else process.env.ADVISOR_REVIEW_MODE = previousMode;
    await rm(root, { recursive: true, force: true });
  }
});
