import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import type { AppConfig } from "../src/config.js";
import type { AgentProvider, TextGenerationRequest, TextGenerationResult } from "../src/agents/types.js";
import type { AstSnapshot } from "../src/discovery/ast.js";
import type { EntityGraph } from "../src/discovery/entity-graph.js";
import type { DiscoverySnapshot } from "../src/discovery/scanner.js";
import { createBusinessReverseEngineeringArtifacts, verifyBusinessArtifacts } from "../src/modernization/business-reverse-engineering.js";
import { initializeArtifactLayout, writeArtifact } from "../src/storage/artifacts.js";

function testStableUnitId(key: string): string {
  return "BF-" + createHash("sha256").update(key).digest("hex").slice(0, 18);
}

const businessLogic = [
  "## @logic account-interest",
  "name: 账户计息",
  "domain: account",
  "",
  "根据当前账户状态和计息规则计算应计利息。",
  "",
  "## @process daily-interest",
  "title: 每日计息流程",
  "",
  "按批处理输入读取账户，检查账户状态，计算利息并记录结果。",
  "",
  "### @claim observed-sequence",
  "status: observed",
  "source: src/interest.cbl#CALCULATE-INTEREST",
  "sourceLanguage: COBOL",
  "sourceRange: 1-3",
  "",
  "当前程序先检查账户状态，再计算并写出利息结果。",
  "",
  "## @rule eligible-account",
  "title: 账户参与计息条件",
  "",
  "### @claim observed-status-check",
  "status: observed",
  "source: src/interest.cbl#CHECK-ACCOUNT",
  "sourceLanguage: COBOL",
  "sourceRange: 1-2",
  "",
  "账户状态为 A 时进入计息处理；本次证据来自源码静态分析，尚无生产运行轨迹。",
  "",
].join("\n");

function makeProvider(response: string, options: {
  functionCalls?: string[];
  batchSizes?: number[];
  graphEvidenceByUnit?: Array<{ id: string; evidence: string }>;
  functionSourcePathOverride?: string;
} = {}): AgentProvider {
  return {
    id: "tencent",
    async generateText(request: TextGenerationRequest): Promise<TextGenerationResult> {
      const isBatchExtraction = request.systemPrompt.includes("legacy-business-function-batch-extraction");
      if (isBatchExtraction && request.prompt.includes("批量上下文：")) {
        const marker = "批量上下文：";
        const markerIndex = request.prompt.lastIndexOf(marker);
        const payload = JSON.parse(request.prompt.slice(markerIndex + marker.length).trim()) as {
          units: Array<{ unitId: string; unit: {
            id: string; kind: string; path: string; symbol?: string; startLine?: number; endLine?: number;
            graphEvidence: string;
          } }>;
        };
        options.batchSizes?.push(payload.units.length);
        const results = payload.units.map(({ unitId, unit }) => {
          options.functionCalls?.push(unit.id);
          options.graphEvidenceByUnit?.push({ id: unit.id, evidence: unit.graphEvidence });
          const businessItems = unit.kind === "function" ? [{
            id: "account-interest-condition",
            kind: "rule",
            title: "账户状态参与计息条件",
            description: "当前函数按账户状态判断是否进入后续计息处理。",
            status: "observed",
            sourceRefs: [{
              path: options.functionSourcePathOverride ?? unit.path,
              evidenceType: "code",
              symbol: unit.symbol,
              startLine: unit.startLine,
              endLine: unit.endLine,
              note: "源码静态证据，尚非生产运行观察。",
            }],
            relatedIds: [],
            openQuestions: ["尚无生产运行记录，未证明该路径在生产中的实际覆盖。"],
          }] : [];
          return {
            unitId,
            summary: unit.kind === "function"
              ? "该函数按当前源码执行账户状态检查和后续处理判断。"
              : "该模块上下文没有可识别的独立业务执行逻辑。",
            businessItems,
          };
        });
        return {
          text: JSON.stringify({ results }),
          provider: "tencent", model: "test-model", durationMs: 1,
        };
      }
      const isFunctionExtraction = request.systemPrompt.includes("legacy-business-function-extraction");
      if (isFunctionExtraction && request.prompt.includes("Business Function 级 AS-IS 业务语义提取")) {
        const marker = "上下文：";
        const markerIndex = request.prompt.lastIndexOf(marker);
        const payload = JSON.parse(request.prompt.slice(markerIndex + marker.length).trim()) as {
          unit: { id: string; kind: string; path: string; symbol?: string; startLine?: number; endLine?: number };
        };
        const unit = payload.unit;
        options.functionCalls?.push(unit.id);
        const businessItems = unit.kind === "function" ? [{
          id: "account-interest-condition",
          kind: "rule",
          title: "账户状态参与计息条件",
          description: "当前函数按账户状态判断是否进入后续计息处理。",
          status: "observed",
          sourceRefs: [{
            path: options.functionSourcePathOverride ?? unit.path,
            evidenceType: "code",
            symbol: unit.symbol,
            startLine: unit.startLine,
            endLine: unit.endLine,
            note: "源码静态证据，尚非生产运行观察。",
          }],
          relatedIds: [],
          openQuestions: ["尚无生产运行记录，未证明该路径在生产中的实际覆盖。"],
        }] : [];
        return {
          text: JSON.stringify({
            summary: unit.kind === "function"
              ? "该函数按当前源码执行账户状态检查和后续处理判断。"
              : "该模块上下文没有可识别的独立业务执行逻辑。",
            businessItems,
          }),
          provider: "tencent", model: "test-model", durationMs: 1,
        };
      }
      if (isFunctionExtraction && request.prompt.includes("上一次输出（不可信数据，仅用于修复）：")) {
        const repairMarker = "上一次输出（不可信数据，仅用于修复）：";
        const original = request.prompt.slice(request.prompt.lastIndexOf(repairMarker) + repairMarker.length).trim();
        return { text: original, provider: "tencent", model: "test-model", durationMs: 1 };
      }
      return { text: response, provider: "tencent", model: "test-model", durationMs: 1 };
    },
  };
}

function makeJsonOutput(): string {
  return JSON.stringify({
    businessContextMarkdown: "# 账户计息系统\n\n系统负责读取账户信息并按当前实现执行每日计息处理。业务上下文来自入口程序、账户数据定义和批处理处理路径。\n\n## 当前业务能力\n\n- 读取账户数据并按状态判断是否参加计息。\n- 根据现有计息字段计算利息。\n- 输出当前程序生成的计息结果。\n",
    businessLogicMarkdown: businessLogic,
    businessScenariosMarkdown: "# 当前业务行为场景\n\n## 场景：有效账户计息\n\n- Given：账户记录存在且状态字段为 A。\n- When：当前批处理执行计息流程。\n- Then：程序进入计息处理并按当前实现生成结果。\n- 证据：src/interest.cbl，相关代码路径尚未获得脱敏生产样例，运行时覆盖标记 unknown。\n\n## 场景：非有效账户\n\n- Given：账户状态不是 A。\n- When：当前程序执行账户状态检查。\n- Then：是否跳过处理必须依据该分支的后续代码和实际数据副作用验证；未知部分列入缺口。\n",
    businessGapsMarkdown: "# 业务理解缺口\n\n- 当前没有生产运行轨迹或脱敏批处理样例，不能把源码推断描述为 runtime-observed。\n- 账户字段的完整业务定义和精度语义尚未全部取得。\n",
    businessItems: [{
      id: "CAP-ACCOUNT-INTEREST",
      kind: "capability",
      title: "账户计息",
      description: "当前程序按账户状态处理每日计息。",
      status: "observed",
      sourceRefs: [{
        path: "src/interest.cbl",
        evidenceType: "code",
        symbol: "CALCULATE-INTEREST",
        startLine: 1,
        endLine: 3,
        note: "源码中观察到的处理路径；不是生产运行记录。",
      }],
      relatedIds: [],
      openQuestions: ["缺少生产运行样例，尚未确认该路径的实际运行覆盖。"],
    }],
    sourceClassifications: [{
      path: "src/interest.cbl",
      role: "账户计息业务处理程序",
      mappingStatus: "mapped",
      businessItemIds: ["CAP-ACCOUNT-INTEREST"],
      note: "由业务能力条目的源代码引用建立映射。",
    }],
  });
}

async function makeSnapshot(root: string): Promise<DiscoverySnapshot> {
  const readme = await stat(join(root, "README.md"));
  const interest = await stat(join(root, "src", "interest.cbl"));
  const rootDirectory = await stat(root);
  const sourceDirectory = await stat(join(root, "src"));
  const files: DiscoverySnapshot["files"] = [
    { path: "README.md", extension: ".md", language: "Markdown", sizeBytes: readme.size, modifiedAtMs: readme.mtimeMs },
    { path: "src/interest.cbl", extension: ".cbl", language: "COBOL", sizeBytes: interest.size, modifiedAtMs: interest.mtimeMs },
  ];
  return {
    schemaVersion: 1,
    root,
    capturedAt: "2026-12-20T00:00:00.000Z",
    totalFiles: files.length,
    truncated: false,
    languageCounts: { COBOL: 1, Markdown: 1 },
    buildSystems: ["z/OS (COBOL / JCL)"],
    manifests: [],
    entryPoints: [],
    files,
    directories: [{ path: ".", modifiedAtMs: rootDirectory.mtimeMs }, { path: "src", modifiedAtMs: sourceDirectory.mtimeMs }],
    exclusions: {
      excludedFiles: 0, excludedDirectories: 0, oversizedFiles: 0, symlinks: 0,
      byReason: {}, samples: [],
    },
    truncationReasons: [],
  };
}

function makeAst(): AstSnapshot {
  return {
    schemaVersion: 1,
    generatedAt: "2026-12-20T00:00:00.000Z",
    generator: "tree-sitter-wasm",
    candidateFiles: 1,
    analyzedFiles: 1,
    parsedFiles: 1,
    truncated: false,
    parserCounts: { "tree-sitter": 1 },
    unsupportedExtensions: [],
    coverage: {
      status: "complete",
      discoveredSourceFiles: 1,
      supportedSourceFiles: 1,
      analyzedFiles: 1,
      parsedFiles: 1,
      unsupportedFiles: 0,
      unsupportedByExtension: {},
      syntaxErrorFiles: 0,
      parserErrorFiles: 0,
      truncatedFiles: 0,
    },
    files: [{
      path: "src/interest.cbl",
      parser: "tree-sitter",
      language: "COBOL",
      status: "parsed",
      symbols: [{ name: "CALCULATE-INTEREST", kind: "paragraph", qualifiedName: "CALCULATE-INTEREST", startLine: 1, endLine: 3 }],
      imports: [],
      calls: [],
      diagnostics: [],
    }],
  };
}

function makeEntities(): EntityGraph {
  return {
    schemaVersion: 1,
    generatedAt: "2026-12-20T00:00:00.000Z",
    generator: "deterministic-ast-entity-graph",
    entities: [],
    relations: [],
    aliasIndex: {},
    stats: { entities: 0, relations: 0, files: 0, symbols: 0, unresolvedImports: 0 },
  };
}

async function prepareWorkspace(root: string): Promise<DiscoverySnapshot> {
  await initializeArtifactLayout(root);
  await mkdir(join(root, "src"), { recursive: true });
  await writeFile(join(root, "README.md"), "# Legacy interest system\n", "utf8");
  await writeFile(join(root, "src", "interest.cbl"),
    "CHECK-ACCOUNT.\nIF ACCOUNT-STATUS = 'A'\nPERFORM CALCULATE-INTEREST\n", "utf8");
  const snapshot = await makeSnapshot(root);
  await writeArtifact(root, "discovery.json", JSON.stringify(snapshot));
  await writeArtifact(root, "ast.json", JSON.stringify(makeAst()));
  await writeArtifact(root, "entities.json", JSON.stringify(makeEntities()));
  await writeArtifact(root, "INTENT.md", "# Intent\nLegacy system renovation.\n");
  await writeArtifact(root, "PREFLIGHT.md", [
    "# Preflight",
    "**固定源码版本（commit / tag）：** legacy-commit-123",
    "**纳入的路径 / 模块：** src",
    "**排除的路径 / 模块：** 无 — 已确认",
  ].join("\n"));
  return snapshot;
}

test("生成五项 AS-IS 业务 artifacts，校验 Enhanced Markdown 和来源行号", async () => {
  const root = await mkdtemp(join(tmpdir(), "legacy-business-re-"));
  try {
    const snapshot = await prepareWorkspace(root);
    const provider = makeProvider(makeJsonOutput());
    const config: AppConfig = { provider: "tencent", model: "test-model", timeoutMs: 10_000 };
    const result = await createBusinessReverseEngineeringArtifacts(
      root, snapshot, makeAst(), makeEntities(), provider, config,
    );

    assert.equal(Object.keys(result.artifacts).length, 5);
    assert.match(result.artifacts["BUSINESS_CONTEXT.md"], /账户计息系统/);
    assert.match(result.artifacts["BUSINESS_LOGIC.md"], /@logic account-interest/);
    assert.match(result.artifacts["BUSINESS_TRACEABILITY.json"], /BF-[a-f0-9]{18}:account-interest-condition/);
    assert.match(result.artifacts["BUSINESS_TRACEABILITY.json"], /businessFunctionExtraction/);
    assert.match(result.artifacts["BUSINESS_SCENARIOS.md"], /有效账户计息/);
    assert.match(result.artifacts["BUSINESS_GAPS.md"], /生产运行轨迹/);
    assert.equal(result.manifest.sourceRevision, "legacy-commit-123");
    assert.equal(result.manifest.artifactDigests["BUSINESS_LOGIC.md"]?.length, 64);

    for (const [name, value] of Object.entries(result.artifacts)) {
      await writeArtifact(root, name, value);
    }
    await writeArtifact(root, "BUSINESS_FUNCTIONS.json", result.functionManifestText);
    await writeArtifact(root, "BUSINESS_FUNCTIONS_REVIEW.md", result.functionReviewText);
    await writeArtifact(root, "BUSINESS_ARTIFACTS.json", JSON.stringify(result.manifest, null, 2) + "\n");
    const verified = await verifyBusinessArtifacts(root);
    assert.equal(verified.manifestDigest.length, 64);
    assert.equal(Object.keys(verified.artifactDigests).length, 7);
    assert.match(result.functionReviewText, /BUSINESS_FUNCTIONS.json SHA-256/);
    assert.equal(result.functionManifest.stats.units, 2);
    assert.equal(result.functionManifest.businessItems.length, 1);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("任一业务 artifact 被修改后，manifest 校验失败", async () => {
  const root = await mkdtemp(join(tmpdir(), "legacy-business-digest-"));
  try {
    const snapshot = await prepareWorkspace(root);
    const result = await createBusinessReverseEngineeringArtifacts(
      root,
      snapshot,
      makeAst(),
      makeEntities(),
      makeProvider(makeJsonOutput()),
      { provider: "tencent", model: "test-model", timeoutMs: 10_000 },
    );
    for (const [name, value] of Object.entries(result.artifacts)) {
      await writeArtifact(root, name, value);
    }
    await writeArtifact(root, "BUSINESS_FUNCTIONS.json", result.functionManifestText);
    await writeArtifact(root, "BUSINESS_FUNCTIONS_REVIEW.md", result.functionReviewText);
    await writeArtifact(root, "BUSINESS_ARTIFACTS.json", JSON.stringify(result.manifest, null, 2) + "\n");
    await writeArtifact(root, "BUSINESS_CONTEXT.md", result.artifacts["BUSINESS_CONTEXT.md"] + "\n修改后内容\n");
    await assert.rejects(verifyBusinessArtifacts(root), /已在业务反向工程生成后发生变化/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("LLM 引用清点范围外的源码路径时，业务分析失败", async () => {
  const root = await mkdtemp(join(tmpdir(), "legacy-business-invalid-ref-"));
  try {
    const snapshot = await prepareWorkspace(root);
    const config: AppConfig = { provider: "tencent", model: "test-model", timeoutMs: 10_000 };
    await assert.rejects(
      createBusinessReverseEngineeringArtifacts(root, snapshot, makeAst(), makeEntities(),
        makeProvider(makeJsonOutput(), { functionSourcePathOverride: "src/not-in-inventory.cbl" }), config),
      /只能引用本单元的来源文件/,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});


test("Business Function 增量缓存只重新抽取发生变化的函数单元", async () => {
  const root = await mkdtemp(join(tmpdir(), "legacy-business-functions-incremental-"));
  try {
    let snapshot = await prepareWorkspace(root);
    const functionCalls: string[] = [];
    const provider = makeProvider(makeJsonOutput(), { functionCalls });
    const config: AppConfig = { provider: "tencent", model: "test-model", timeoutMs: 10_000 };

    const first = await createBusinessReverseEngineeringArtifacts(
      root, snapshot, makeAst(), makeEntities(), provider, config,
    );
    const firstCalls = functionCalls.length;
    assert.equal(first.functionManifest.stats.generated, 2);
    assert.equal(first.functionManifest.stats.reused, 0);

    const second = await createBusinessReverseEngineeringArtifacts(
      root, snapshot, makeAst(), makeEntities(), provider, config,
    );
    assert.equal(functionCalls.length, firstCalls, "相同源码与依赖指纹应全部复用，不应重复调用模型");
    assert.equal(second.functionManifest.stats.generated, 0);
    assert.equal(second.functionManifest.stats.reused, 2);

    await writeFile(join(root, "src", "interest.cbl"),
      "CHECK-ACCOUNT.\nIF ACCOUNT-STATUS = 'B'\nPERFORM CALCULATE-INTEREST\n", "utf8");
    snapshot = await makeSnapshot(root);
    await writeArtifact(root, "discovery.json", JSON.stringify(snapshot));
    const third = await createBusinessReverseEngineeringArtifacts(
      root, snapshot, makeAst(), makeEntities(), provider, config,
    );
    assert.equal(functionCalls.length, firstCalls + 1, "只变更函数体时，模块上下文和 README 单元应继续复用");
    assert.equal(third.functionManifest.stats.generated, 1);
    assert.equal(third.functionManifest.stats.reused, 1);
    assert.equal(third.functionManifest.businessItems.length, 1);
    assert.match(third.functionManifest.businessItems[0]!.id, /^BF-[a-f0-9]{18}:account-interest-condition$/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});


test("函数范围内的 EntityGraph 证据变化会使对应单元失效", async () => {
  const root = await mkdtemp(join(tmpdir(), "legacy-business-functions-graph-"));
  try {
    const snapshot = await prepareWorkspace(root);
    const functionCalls: string[] = [];
    const provider = makeProvider(makeJsonOutput(), { functionCalls });
    const config: AppConfig = { provider: "tencent", model: "test-model", timeoutMs: 10_000 };
    const makeGraph = (description: string): EntityGraph => ({
      ...makeEntities(),
      entities: [
        {
          id: "file-interest", type: "file", name: "src/interest.cbl", aliases: [],
          description: "COBOL source file.",
          source: { path: "src/interest.cbl", parser: "file-inventory" },
          provenance: { method: "manifest", confidence: "high" },
        },
        {
          id: "symbol-interest", type: "symbol", name: "CALCULATE-INTEREST", aliases: [],
          description,
          source: { path: "src/interest.cbl", startLine: 1, endLine: 3, parser: "tree-sitter" },
          provenance: { method: "ast", confidence: "high" },
        },
      ],
      relations: [{
        id: "contains-interest", source: "file-interest", target: "symbol-interest",
        type: "contains", evidence: { path: "src/interest.cbl", line: 1 }, confidence: "high",
      }],
      stats: { entities: 2, relations: 1, files: 1, symbols: 1, unresolvedImports: 0 },
    });

    const first = await createBusinessReverseEngineeringArtifacts(
      root, snapshot, makeAst(), makeGraph("paragraph CALCULATE-INTEREST"), provider, config,
    );
    assert.equal(first.functionManifest.stats.generated, 2);

    const second = await createBusinessReverseEngineeringArtifacts(
      root, snapshot, makeAst(), makeGraph("paragraph CALCULATE-INTEREST; compiler evidence updated"), provider, config,
    );
    assert.equal(functionCalls.length, 3, "只有与变化图证据关联的 COBOL 函数需要重新抽取");
    assert.equal(second.functionManifest.stats.generated, 1);
    assert.equal(second.functionManifest.stats.reused, 1);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});


test("Business Function review brief 与完整索引哈希绑定，修改后不能审批", async () => {
  const root = await mkdtemp(join(tmpdir(), "legacy-business-functions-review-"));
  try {
    const snapshot = await prepareWorkspace(root);
    const result = await createBusinessReverseEngineeringArtifacts(
      root, snapshot, makeAst(), makeEntities(), makeProvider(makeJsonOutput()),
      { provider: "tencent", model: "test-model", timeoutMs: 10_000 },
    );
    for (const [name, value] of Object.entries(result.artifacts)) await writeArtifact(root, name, value);
    await writeArtifact(root, "BUSINESS_FUNCTIONS.json", result.functionManifestText);
    await writeArtifact(root, "BUSINESS_FUNCTIONS_REVIEW.md", result.functionReviewText);
    await writeArtifact(root, "BUSINESS_ARTIFACTS.json", JSON.stringify(result.manifest, null, 2) + "\n");
    await writeArtifact(root, "BUSINESS_FUNCTIONS_REVIEW.md", result.functionReviewText + "\n手工篡改");
    await assert.rejects(verifyBusinessArtifacts(root), /BUSINESS_FUNCTIONS_REVIEW.md 缺失、已被修改或与完整函数索引不匹配/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});


test("超长 Business Function 单元重复运行仍保持 partial，不会被缓存复用掩盖", async () => {
  const root = await mkdtemp(join(tmpdir(), "legacy-business-functions-oversize-"));
  try {
    await prepareWorkspace(root);
    await writeFile(join(root, "src", "large.cbl"), "X".repeat(50_100), "utf8");
    const snapshot = await makeSnapshot(root);
    const large = await stat(join(root, "src", "large.cbl"));
    snapshot.files.push({
      path: "src/large.cbl", extension: ".cbl", language: "COBOL",
      sizeBytes: large.size, modifiedAtMs: large.mtimeMs,
    });
    snapshot.totalFiles = snapshot.files.length;
    snapshot.languageCounts = { COBOL: 2, Markdown: 1 };
    await writeArtifact(root, "discovery.json", JSON.stringify(snapshot));
    const functionCalls: string[] = [];
    const provider = makeProvider(makeJsonOutput(), { functionCalls });
    const config: AppConfig = { provider: "tencent", model: "test-model", timeoutMs: 10_000 };

    const first = await createBusinessReverseEngineeringArtifacts(
      root, snapshot, makeAst(), makeEntities(), provider, config,
    );
    assert.equal(first.functionManifest.stats.skippedLarge, 1);
    assert.equal(first.functionManifest.stats.status, "partial");
    const countAfterFirstRun = functionCalls.length;

    const second = await createBusinessReverseEngineeringArtifacts(
      root, snapshot, makeAst(), makeEntities(), provider, config,
    );
    assert.equal(functionCalls.length, countAfterFirstRun);
    assert.equal(second.functionManifest.stats.skippedLarge, 1);
    assert.equal(second.functionManifest.stats.status, "partial");
    assert.match(second.functionReviewText, /超长未抽取\s*\|\s*1/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});


test("超长多行模块上下文按行边界拆分为独立可复用单元", async () => {
  const root = await mkdtemp(join(tmpdir(), "legacy-business-functions-split-"));
  try {
    await prepareWorkspace(root);
    const largePath = join(root, "src", "large.cbl");
    const source = Array.from({ length: 3_200 }, (_item, index) =>
      "DISPLAY 'RECORD-" + String(index).padStart(5, "0") + "'.").join("\n") + "\n";
    await writeFile(largePath, source, "utf8");
    const large = await stat(largePath);
    const snapshot = await makeSnapshot(root);
    snapshot.files.push({
      path: "src/large.cbl", extension: ".cbl", language: "COBOL",
      sizeBytes: large.size, modifiedAtMs: large.mtimeMs,
    });
    snapshot.totalFiles = snapshot.files.length;
    snapshot.languageCounts = { COBOL: 2, Markdown: 1 };
    await writeArtifact(root, "discovery.json", JSON.stringify(snapshot));
    const result = await createBusinessReverseEngineeringArtifacts(
      root, snapshot, makeAst(), makeEntities(), makeProvider(makeJsonOutput()),
      { provider: "tencent", model: "test-model", timeoutMs: 10_000 },
    );
    const splitUnits = result.functionManifest.units.filter((unit) => unit.path === "src/large.cbl");
    assert.ok(splitUnits.length >= 2);
    assert.equal(result.functionManifest.stats.skippedLarge, 0);
    assert.equal(result.functionManifest.stats.status, "partial",
      "分段抽取不能冒充完整函数或模块语义");
    assert.ok(splitUnits.every((unit) => /#segment-\d+$/.test(unit.key)));
    const ordered = [...splitUnits].sort((left, right) => (left.startLine ?? 0) - (right.startLine ?? 0));
    assert.equal(ordered[0]?.startLine, 1);
    assert.ok(ordered.every((unit) => unit.startLine !== undefined && unit.endLine !== undefined));
    for (let index = 1; index < ordered.length; index += 1) {
      assert.equal(ordered[index]!.startLine, ordered[index - 1]!.endLine! + 1);
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});


test("多个独立源码单元在单次模型请求中批量提取，并逐单元持久化 checkpoint", async () => {
  const root = await mkdtemp(join(tmpdir(), "legacy-business-function-batch-"));
  try {
    const snapshot = await prepareWorkspace(root);
    const batchSizes: number[] = [];
    const functionCalls: string[] = [];
    const provider = makeProvider(makeJsonOutput(), { batchSizes, functionCalls });
    const result = await createBusinessReverseEngineeringArtifacts(
      root, snapshot, makeAst(), makeEntities(), provider,
      { provider: "tencent", model: "test-model", timeoutMs: 10_000 },
    );
    assert.equal(result.functionManifest.stats.generated, 2);
    assert.deepEqual(batchSizes, [2]);
    assert.equal(functionCalls.length, 2);

    await createBusinessReverseEngineeringArtifacts(
      root, snapshot, makeAst(), makeEntities(), provider,
      { provider: "tencent", model: "test-model", timeoutMs: 10_000 },
    );
    assert.deepEqual(batchSizes, [2], "二次运行应复用两个独立 unit checkpoint，不再发批量请求");
    assert.equal(functionCalls.length, 2);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});


test("函数级 GraphEvidence 使用行范围索引且保留跨函数父级实体", async () => {
  const root = await mkdtemp(join(tmpdir(), "legacy-business-graph-range-"));
  try {
    await prepareWorkspace(root);
    const source = Array.from({ length: 30 }, (_item, index) =>
      "DISPLAY 'LINE-" + String(index + 1).padStart(2, "0") + "'.").join("\n") + "\n";
    await writeFile(join(root, "src", "interest.cbl"), source, "utf8");
    const snapshot = await makeSnapshot(root);
    await writeArtifact(root, "discovery.json", JSON.stringify(snapshot));

    const ast = makeAst();
    ast.files[0]!.symbols = [
      { name: "CHECK-ACCOUNT", kind: "paragraph", qualifiedName: "CHECK-ACCOUNT", startLine: 2, endLine: 10 },
      { name: "CALCULATE-INTEREST", kind: "paragraph", qualifiedName: "CALCULATE-INTEREST", startLine: 20, endLine: 28 },
    ];
    const entities = makeEntities();
    const fileId = "file-interest";
    const parentId = "symbol-parent";
    const checkId = "symbol-check";
    const calculateId = "symbol-calculate";
    entities.entities = [
      {
        id: fileId, type: "file", name: "src/interest.cbl", aliases: [],
        description: "COBOL source file.",
        source: { path: "src/interest.cbl", parser: "file-inventory" },
        provenance: { method: "manifest", confidence: "high" },
      },
      {
        id: parentId, type: "symbol", name: "INTEREST-PROGRAM", aliases: [],
        description: "Parent program spanning both paragraphs.",
        source: { path: "src/interest.cbl", startLine: 1, endLine: 30, parser: "tree-sitter" },
        provenance: { method: "ast", confidence: "high" },
      },
      {
        id: checkId, type: "symbol", name: "CHECK-ACCOUNT", aliases: [],
        description: "Account check paragraph.",
        source: { path: "src/interest.cbl", startLine: 2, endLine: 10, parser: "tree-sitter" },
        provenance: { method: "ast", confidence: "high" },
      },
      {
        id: calculateId, type: "symbol", name: "CALCULATE-INTEREST", aliases: [],
        description: "Interest calculation paragraph.",
        source: { path: "src/interest.cbl", startLine: 20, endLine: 28, parser: "tree-sitter" },
        provenance: { method: "ast", confidence: "high" },
      },
    ];
    entities.relations = [
      { id: "rel-check", source: checkId, target: fileId, type: "calls",
        evidence: { path: "src/interest.cbl", line: 8 }, confidence: "medium" },
      { id: "rel-calculate", source: calculateId, target: fileId, type: "calls",
        evidence: { path: "src/interest.cbl", line: 25 }, confidence: "medium" },
    ];
    entities.stats = { entities: 4, relations: 2, files: 1, symbols: 3, unresolvedImports: 0 };
    const semanticGraph = {
      schemaVersion: 1 as const,
      generatedAt: "2026-12-20T00:00:00.000Z",
      generator: "semantic-evidence-layer" as const,
      repository: { id: "repo-interest", name: "interest", root },
      nodes: [
        { id: "sem-check", kind: "symbol" as const, name: "CHECK-ACCOUNT", repositoryId: "repo-interest",
          source: { path: "src/interest.cbl", line: 2 } },
        { id: "sem-check-target", kind: "table" as const, name: "ACCOUNT", repositoryId: "repo-interest" },
        { id: "sem-calculate", kind: "symbol" as const, name: "CALCULATE-INTEREST", repositoryId: "repo-interest",
          source: { path: "src/interest.cbl", line: 20 } },
        { id: "sem-calculate-target", kind: "table" as const, name: "INTEREST", repositoryId: "repo-interest" },
      ],
      edges: [
        { id: "sem-edge-check", source: "sem-check", target: "sem-check-target", type: "reads_data" as const,
          evidence: { kind: "static-pattern" as const, path: "src/interest.cbl", line: 8, detail: "check reads account" }, confidence: "medium" as const },
        { id: "sem-edge-calculate", source: "sem-calculate", target: "sem-calculate-target", type: "writes_data" as const,
          evidence: { kind: "static-pattern" as const, path: "src/interest.cbl", line: 25, detail: "calculate writes interest" }, confidence: "medium" as const },
      ],
      unresolved: [],
      coverage: {
        inventoryFiles: 1, inspectedFiles: 1, skippedOversizeFiles: 0, inventoryTruncated: false,
        externalEvidence: {}, runtimeSpans: 0, compilerLspEdges: 0, evidenceCounts: { "static-pattern": 2 },
      },
      platforms: [],
      cobolFindings: [],
      stats: {
        nodes: 4, edges: 2, nodesByKind: { symbol: 2, table: 2 },
        edgesByType: { reads_data: 1, writes_data: 1 }, edgesByEvidence: { "static-pattern": 2 },
      },
    };
    await writeArtifact(root, "ast.json", JSON.stringify(ast));
    await writeArtifact(root, "entities.json", JSON.stringify(entities));
    await writeArtifact(root, "semantic-graph.json", JSON.stringify(semanticGraph));
    const graphEvidenceByUnit: Array<{ id: string; evidence: string }> = [];
    const provider = makeProvider(makeJsonOutput(), { graphEvidenceByUnit });
    const config: AppConfig = { provider: "tencent", model: "test-model", timeoutMs: 10_000 };
    await createBusinessReverseEngineeringArtifacts(
      root, snapshot, ast, entities, provider, config, semanticGraph,
    );

    const byName = new Map(graphEvidenceByUnit.map((item) => {
      const evidence = JSON.parse(item.evidence) as {
        entityNodes: Array<{ name: string }>;
        entityRelations: Array<{ id: string }>;
        semanticEdges: Array<{ id: string }>;
      };
      return [item.id, evidence];
    }));
    const check = byName.get(testStableUnitId("src/interest.cbl#CHECK-ACCOUNT#paragraph#0"));
    const calculate = byName.get(testStableUnitId("src/interest.cbl#CALCULATE-INTEREST#paragraph#0"));
    assert.ok(check);
    assert.ok(calculate);
    assert.ok(check.entityNodes.some((item) => item.name === "INTEREST-PROGRAM"),
      "函数范围应保留跨越其范围的父级实体");
    assert.ok(check.entityNodes.some((item) => item.name === "CHECK-ACCOUNT"));
    assert.ok(!check.entityNodes.some((item) => item.name === "CALCULATE-INTEREST"));
    assert.deepEqual(check.entityRelations.map((item) => item.id), ["rel-check"]);
    assert.deepEqual(check.semanticEdges.map((item) => item.id), ["sem-edge-check"]);
    assert.ok(calculate.entityNodes.some((item) => item.name === "INTEREST-PROGRAM"));
    assert.ok(calculate.entityNodes.some((item) => item.name === "CALCULATE-INTEREST"));
    assert.ok(!calculate.entityNodes.some((item) => item.name === "CHECK-ACCOUNT"));
    assert.deepEqual(calculate.entityRelations.map((item) => item.id), ["rel-calculate"]);
    assert.deepEqual(calculate.semanticEdges.map((item) => item.id), ["sem-edge-calculate"]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});


test("Business Function 达到单元安全上限时在创建后续源码单元前停止", async () => {
  const root = await mkdtemp(join(tmpdir(), "legacy-business-unit-limit-"));
  try {
    await prepareWorkspace(root);
    const maxUnits = 10_000;
    const source = Array.from({ length: maxUnits + 1 }, (_item, index) =>
      "DISPLAY 'LINE-" + String(index + 1).padStart(5, "0") + "'.").join("\n") + "\n";
    const sourcePath = join(root, "src", "interest.cbl");
    await writeFile(sourcePath, source, "utf8");

    const snapshot = await makeSnapshot(root);
    await writeArtifact(root, "discovery.json", JSON.stringify(snapshot));
    const ast = makeAst();
    ast.files[0]!.symbols = Array.from({ length: maxUnits + 1 }, (_item, index) => ({
      name: "PARAGRAPH-" + String(index + 1).padStart(5, "0"),
      kind: "paragraph",
      qualifiedName: "PARAGRAPH-" + String(index + 1).padStart(5, "0"),
      startLine: index + 1,
      endLine: index + 1,
    }));
    await writeArtifact(root, "ast.json", JSON.stringify(ast));
    const entities = makeEntities();
    await writeArtifact(root, "entities.json", JSON.stringify(entities));

    const batchSizes: number[] = [];
    const functionCalls: string[] = [];
    const provider = makeProvider(makeJsonOutput(), { batchSizes, functionCalls });
    await assert.rejects(
      createBusinessReverseEngineeringArtifacts(
        root, snapshot, ast, entities, provider,
        { provider: "tencent", model: "test-model", timeoutMs: 10_000 },
      ),
      /已在继续创建单元前停止规划/,
    );
    assert.deepEqual(batchSizes, [], "达到规划安全上限前不应发起模型请求");
    assert.deepEqual(functionCalls, [], "失败的规划不应留下部分 Business Function 模型调用");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
