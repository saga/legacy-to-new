import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import type { AgentProvider, TextGenerationRequest, TextGenerationResult } from "../../src/agents/types.js";
import type { AppConfig } from "../../src/config.js";
import { analyzeRepositoryAst } from "../../src/discovery/ast.js";
import { buildEntityGraph } from "../../src/discovery/entity-graph.js";
import { buildCodeEvidenceGraph } from "../../src/discovery/evidence-graph.js";
import { scanRepository } from "../../src/discovery/scanner.js";
import { createAssessment, createMigrationPlan } from "../../src/modernization/service.js";
import { RunLogger } from "../../src/observability/run-logger.js";
import { readWorkspaceFile, writeWorkspaceFile } from "../../src/storage/artifacts.js";

class RecordingProvider implements AgentProvider {
  readonly id = "copilot" as const;
  requests: TextGenerationRequest[] = [];
  private failuresLeft: number;
  constructor(private readonly synthesisSummary = "Reviewable proposal", failures = 0) {
    this.failuresLeft = failures;
  }

  async generateText(request: TextGenerationRequest): Promise<TextGenerationResult> {
    this.requests.push(request);
    if (this.failuresLeft > 0) {
      this.failuresLeft -= 1;
      const error = new Error("连接被重置") as Error & { code: string };
      error.code = "ECONNRESET";
      throw error;
    }
    const name = /"name"\s*:\s*"([^"]+)"/.exec(request.systemPrompt)?.[1] ?? "";
    let text: string;
    if (name === "assessment-synthesis") {
      text = JSON.stringify({
        title: "Assessment",
        completeness: "preliminary",
        executiveSummary: this.synthesisSummary,
        findings: [],
        risks: [],
        modernizationOptions: [],
        unknowns: [],
        nextSteps: [],
      });
    } else if (name === "planning-synthesis") {
      text = JSON.stringify({
        title: "Reviewable proposal",
        targetStack: null,
        workPackages: [],
        validationGates: [],
        risks: [],
        assumptions: [],
        overallRollback: "Restore the approved baseline.",
      });
    } else {
      text = JSON.stringify({
        summary: "Reviewable specialist memo",
        findings: [],
        risks: [],
        unknowns: [],
        followUpEvidence: [],
      });
    }
    return { text, provider: this.id, model: request.model, durationMs: 1 };
  }
}
const config: AppConfig = { provider: "copilot", model: "unit-test-model", timeoutMs: 10_000 };

async function writeApprovedBusinessArtifacts(root: string): Promise<void> {
  const traceability = {
    schemaVersion: 1,
    sourceRevision: "test-source-revision",
    inventory: {
      totalFiles: 2,
      mappedFiles: 1,
      partiallyMappedFiles: 0,
      unmappedFiles: 0,
      unknownFiles: 1,
      businessItems: 1,
      businessItemsWithoutSource: 0,
    },
    businessItems: [{
      id: "CAP-TEST",
      kind: "capability",
      title: "测试业务能力",
      description: "当前系统的测试业务能力。",
      status: "observed",
      sourceRefs: [{ path: "src/main.ts", evidenceType: "code", startLine: 1, endLine: 1 }],
      relatedIds: [],
      openQuestions: [],
    }],
    sourceFiles: [
      { path: "src/main.ts", language: "TypeScript", sizeBytes: 64, role: "业务入口", mappingStatus: "mapped", businessItemIds: ["CAP-TEST"], note: "" },
      { path: "README.md", language: "Markdown", sizeBytes: 32, role: "项目说明", mappingStatus: "unknown", businessItemIds: [], note: "未获得业务映射证据。" },
    ],
    unmappedSourcePaths: [],
    unknownSourcePaths: ["README.md"],
    unresolvedBusinessItemIds: [],
    limitations: ["测试夹具只提供有限业务证据。"],
  };
  const files: Record<string, string> = {
    "BUSINESS_CONTEXT.md": "# 测试系统业务上下文\n\n当前系统提供测试业务能力。\n",
    "BUSINESS_LOGIC.md": "# 测试系统业务逻辑\n\n## @logic test-logic\nname: 测试业务逻辑\n\n## @rule current-behavior\ntitle: 当前行为\n\n当前实现行为作为保真基线。\n",
    "BUSINESS_TRACEABILITY.json": JSON.stringify(traceability, null, 2) + "\n",
    "BUSINESS_SCENARIOS.md": "# 测试业务场景\n\n## 正常场景\n\n- Given：有效输入。\n- When：调用当前入口。\n- Then：返回当前实现结果。\n",
    "BUSINESS_GAPS.md": "# 测试业务缺口\n\n- 运行时证据尚未提供。\n",
  };
  for (const [name, content] of Object.entries(files)) {
    await writeWorkspaceFile(root, name, content);
  }
  await writeWorkspaceFile(root, "BUSINESS_ARTIFACTS.json", JSON.stringify({
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    sourceRevision: "test-source-revision",
    analysisFingerprint: "a".repeat(64),
    inputFingerprints: {
      discovery: "b".repeat(64),
      ast: "c".repeat(64),
      entities: "d".repeat(64),
      semanticGraph: null,
    },
    sourceFileDigests: {
      "README.md": "e".repeat(64),
      "src/main.ts": "f".repeat(64),
    },
    coverage: {
      status: "complete",
      inventoryFiles: 2,
      inventoryTruncated: false,
      sourceExcerptFiles: 2,
      omittedSourceExcerptFiles: 0,
      astCandidateFiles: 1,
      astAnalyzedFiles: 1,
      astOmittedFiles: 0,
      astCoverageStatus: "complete",
      entityCount: 0,
      omittedEntityCount: 0,
      relationCount: 0,
      omittedRelationCount: 0,
      semanticEvidenceSupplied: false,
    },
    artifactDigests: Object.fromEntries(Object.keys(files).map((name) => [name, "a".repeat(64)])),
  }, null, 2) + "\n");
}

test("assessment and planning consume AST/graph evidence and Skill instructions with redacted file excerpts", async () => {
  const root = await mkdtemp(join(tmpdir(), "legacy-modernization-"));
  try {
    await mkdir(join(root, "src"), { recursive: true });
    await writeFile(join(root, "README.md"), "# Legacy system\nA small application.\n");
    await writeFile(join(root, "package.json"), JSON.stringify({ name: "legacy-example", apiKey: "never-send-this-value" }, null, 2));
    await writeFile(join(root, "src", "main.ts"), "export const start = () => true;\n");
    await writeFile(join(root, "INTENT.md"), "Desired outcome: improve reliability\nclientSecret: do-not-send-intent-secret\n");
    await writeFile(join(root, "PREFLIGHT.md"), "Approved boundary: whole application\nAuthorization: Bearer do-not-send-preflight-token\n");
    const snapshot = await scanRepository(root);
    const ast = await analyzeRepositoryAst(root, snapshot);
    const graph = buildCodeEvidenceGraph(buildEntityGraph(snapshot, ast));
    await writeApprovedBusinessArtifacts(root);
    const provider = new RecordingProvider();
    const assessment = await createAssessment(root, snapshot, ast, graph,
      "Workflow skill instructions", "Assessment skill instructions", provider, config);
    assert.match(assessment, /Reviewable proposal/);
    assert.equal(provider.requests.length, 5); // four isolated specialists plus synthesis
    assert.match(provider.requests[0]!.prompt, /Architecture and module-boundary analyst/);
    assert.match(provider.requests[1]!.prompt, /Dependency and data-flow analyst/);
    assert.match(provider.requests[2]!.prompt, /Business and data-boundary analyst/);
    assert.match(provider.requests[3]!.prompt, /risk challenger/i);
    assert.match(provider.requests[4]!.prompt, /Synthesize the isolated specialist memos/);
    assert.match(provider.requests[4]!.prompt, /Specialist memos/);
    assert.ok(provider.requests[0]!.prompt.includes("package.json"));
    assert.ok(provider.requests[0]!.prompt.includes("Workflow skill instructions"));
    const assessmentPayloads = provider.requests.slice(0, 5)
      .map((request) => request.prompt + "\n" + request.systemPrompt).join("\n");
    assert.ok(assessmentPayloads.includes("[已遮蔽]"));
    assert.doesNotMatch(assessmentPayloads,
      /do-not-send-intent-secret|do-not-send-preflight-token|never-send-this-value/);
    assert.equal(provider.requests[0]!.model, "unit-test-model");
    assert.equal(provider.requests[0]!.cwd, root);
    const rawArtifact = await readWorkspaceFile(root, "evidence/agents/assessment/assessment.architecture.md");
    assert.equal(rawArtifact, undefined);

    const plan = await createMigrationPlan(root, snapshot, ast, graph, assessment,
      "Workflow skill instructions", "Planning skill instructions", provider, config);
    assert.match(plan, /Reviewable proposal/);
    assert.equal(provider.requests.length, 9); // three isolated planning specialists plus synthesis
    assert.match(provider.requests[5]!.prompt, /Migration sequencing and work-package planner/);
    assert.match(provider.requests[6]!.prompt, /Equivalence and verification designer/);
    assert.match(provider.requests[8]!.prompt, /Planning skill instructions|Specialist memos/i);
    assert.match(provider.requests[8]!.prompt, /codemod/i);
    assert.match(provider.requests[8]!.prompt, /not sequence the full estate/i);
    assert.doesNotMatch(provider.requests.slice(5).map((request) => request.prompt).join("\n"),
      /do-not-send-intent-secret|do-not-send-preflight-token/);
  } finally { await rm(root, { recursive: true, force: true }); }
});


test("assessment labels truncated inventory and AST evidence as preliminary coverage", async () => {
  const root = await mkdtemp(join(tmpdir(), "legacy-modernization-partial-"));
  try {
    await writeFile(join(root, "README.md"), "# Partial system\n");
    await writeFile(join(root, "entry.ts"), "export function start() { return true; }\n");
    const snapshot = await scanRepository(root);
    const ast = await analyzeRepositoryAst(root, snapshot);
    const graph = buildCodeEvidenceGraph(buildEntityGraph(snapshot, ast));
    const partialSnapshot = { ...snapshot, totalFiles: 3_500, truncated: true };
    const partialAst = { ...ast, candidateFiles: 2_600, analyzedFiles: 2_000, truncated: true };
    await writeApprovedBusinessArtifacts(root);
    const provider = new RecordingProvider();
    await createAssessment(root, partialSnapshot, partialAst, graph,
      "Workflow skill instructions", "Assessment skill instructions", provider, config);
    assert.equal(provider.requests.length, 5);
    const prompt = provider.requests[4]!.prompt;
    assert.match(prompt, /"truncated":\s*true/);
    assert.match(prompt, /"omitted":\s*600/);
    assert.match(prompt, /preliminary/);
    assert.match(prompt, /unknown, not evidence of absence/);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("assessment keeps scope and supplied-artifact facts visible when inventory is large", async () => {
  const root = await mkdtemp(join(tmpdir(), "legacy-modernization-large-"));
  try {
    await writeFile(join(root, "README.md"), "# Large system\n");
    await writeFile(join(root, "entry.ts"), "export function start() { return true; }\n");
    await mkdir(join(root, ".legacy-modernization"), { recursive: true });
    await writeFile(join(root, ".legacy-modernization", "INTENT.md"), "Desired outcome: keep scope visible\n");
    await writeFile(join(root, ".legacy-modernization", "PREFLIGHT.md"), "Approved boundary: whole application\n");
    const snapshot = await scanRepository(root);
    const ast = await analyzeRepositoryAst(root, snapshot);
    const graph = buildCodeEvidenceGraph(buildEntityGraph(snapshot, ast));
    const manyFiles = Array.from({ length: 1_200 }, (_, index) => ({
      path: "src/generated/module-" + String(index).padStart(4, "0") + ".ts",
      extension: ".ts", language: "TypeScript", sizeBytes: 1_000, modifiedAtMs: 1,
    }));
    const largeSnapshot = {
      ...snapshot,
      totalFiles: manyFiles.length + snapshot.files.length,
      files: [...snapshot.files, ...manyFiles],
    };
    await writeApprovedBusinessArtifacts(root);
    const provider = new RecordingProvider();
    await createAssessment(root, largeSnapshot, ast, graph,
      "Workflow skill instructions", "Assessment skill instructions", provider, config);
    const architecturePrompt = provider.requests[0]!.prompt;
    assert.match(architecturePrompt, /### suppliedArtifacts/);
    assert.match(architecturePrompt, /### scope \(INTENT\.md and PREFLIGHT\.md, redacted\)/);
    assert.match(architecturePrompt, /Approved boundary: whole application/);
    assert.match(architecturePrompt, /Desired outcome: keep scope visible/);
    assert.match(architecturePrompt, /"supplied":true/);
    const synthesisPrompt = provider.requests[4]!.prompt;
    assert.match(synthesisPrompt, /Approved boundary: whole application/);
    assert.match(synthesisPrompt, /### unified code evidence graph summary/);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("synthesis output is not truncated by the specialist summary budget", async () => {
  const root = await mkdtemp(join(tmpdir(), "legacy-modernization-synthesis-"));
  try {
    await writeFile(join(root, "README.md"), "# System\n");
    await writeFile(join(root, "entry.ts"), "export function start() { return true; }\n");
    const snapshot = await scanRepository(root);
    const ast = await analyzeRepositoryAst(root, snapshot);
    const graph = buildCodeEvidenceGraph(buildEntityGraph(snapshot, ast));
    const longText = "## Section\n\n" + "evidence ".repeat(1_500);
    await writeApprovedBusinessArtifacts(root);
    const provider = new RecordingProvider(longText);
    const assessment = await createAssessment(root, snapshot, ast, graph,
      "Workflow skill instructions", "Assessment skill instructions", provider, config,
      { maxSummaryChars: 1_000 });
    assert.equal(provider.requests.length, 5);
    assert.ok(assessment.includes(longText.trim()), "结构化综合输出不应受专家摘要预算截断");
    assert.doesNotMatch(assessment, /Specialist output truncated/);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("specialist request retries once on transient failure and logs audit fields", async () => {
  const root = await mkdtemp(join(tmpdir(), "legacy-modernization-retry-"));
  try {
    await writeFile(join(root, "README.md"), "# System\n");
    await writeFile(join(root, "entry.ts"), "export function start() { return true; }\n");
    const snapshot = await scanRepository(root);
    const ast = await analyzeRepositoryAst(root, snapshot);
    const graph = buildCodeEvidenceGraph(buildEntityGraph(snapshot, ast));
    const logger = new RunLogger(root, { command: "assess", workflowVersion: 2 });
    await writeApprovedBusinessArtifacts(root);
    const provider = new RecordingProvider("Reviewable proposal", 1);
    const assessment = await createAssessment(root, snapshot, ast, graph,
      "Workflow skill instructions", "Assessment skill instructions", provider, config,
      { logger, maxParallelAgents: 1 });
    await logger.flush();
    assert.match(assessment, /Reviewable proposal/);
    assert.equal(provider.requests.length, 6);
    const records = (await readWorkspaceFile(root, logger.path))!.trim().split("\n")
      .map((line) => JSON.parse(line) as Record<string, unknown>);
    const failed = records.filter((record) => record.event === "agent.request.failed");
    assert.equal(failed.length, 1);
    assert.equal(failed[0]!.attempt, 1);
    assert.equal(failed[0]!.willRetry, true);
    const completed = records.filter((record) => record.event === "agent.request.completed");
    assert.equal(completed.length, 5);
    assert.equal(completed[0]!.attempt, 2);
    for (const record of completed) {
      assert.equal(typeof record.summarySha256, "string");
      assert.equal(typeof record.outputChars, "number");
      assert.ok(record.usage);
    }
    const subagents = records.find((record) => record.event === "stage.subagents.completed");
    assert.equal(subagents?.stage, "assessment");
    const specialists = subagents?.specialists as Array<Record<string, unknown>>;
    assert.equal(specialists.length, 4);
    for (const item of specialists) {
      assert.equal(item.artifact, undefined);
      assert.equal(typeof item.summarySha256, "string");
      assert.ok((item.rawChars as number) > 0);
    }
    const started = records.filter((record) => record.event === "agent.request.started");
    assert.ok(started.every((record) => Array.isArray(record.inputRefs) && record.inputRefs.length > 1));
    assert.equal(records.some((record) => record.requestId === "undefined"), false);
  } finally { await rm(root, { recursive: true, force: true }); }
});
