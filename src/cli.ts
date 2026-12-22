#!/usr/bin/env node
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfig } from "./config.js";
import { createAgentProvider } from "./agents/factory.js";
import { createAgentResolver, loadAgentRouting, resolveAgentSelection } from "./agents/routing.js";
import { analyzeRepositoryAst, summarizeUnparsedSourceFiles, type AstSnapshot } from "./discovery/ast.js";
import { buildEntityGraph, type EntityGraph } from "./discovery/entity-graph.js";
import { buildCodeEvidenceGraph, findCodeEvidencePathsDetailed, getCodeEvidenceImpact, queryCodeEvidenceGraph, type CodeEvidenceGraph } from "./discovery/evidence-graph.js";
import { buildCoverageLedger, type CoverageLedger } from "./discovery/coverage-ledger.js";
import { writeSemanticAnalysisQueue, type SemanticAnalysisQueue } from "./discovery/semantic-queue.js";
import { renderSemanticPreAnalysisReview, runSemanticPreAnalysis } from "./modernization/semantic-preanalysis.js";
import { runShardedAnalysis } from "./discovery/shards.js";
import { buildSemanticGraph, type SemanticGraph } from "./semantic/graph.js";
import { assertDiscoveryFresh, scanRepository, type DiscoverySnapshot } from "./discovery/scanner.js";
import { createAssessment, createMigrationPlan } from "./modernization/service.js";
import { createBusinessReverseEngineeringArtifacts, verifyBusinessArtifacts } from "./modernization/business-reverse-engineering.js";
import { analyzeLegacyHazards, verifyLegacyHazards } from "./modernization/legacy-hazards.js";
import { importBehaviorRun, compareBehaviorRun } from "./modernization/behavior-baseline.js";
import { loadCapabilitySkill, loadWorkflowSkill } from "./skills/loader.js";
import { readArtifact, readWorkspaceFile, writeWorkspaceFile } from "./storage/artifacts.js";
import { generateCobolJavaRecord } from "./transformation/cobol-java.js";
import { generateCppProject, type CppTargetOptions } from "./transformation/cpp.js";
import { analyzeCppWithClang, type CppClangAnalysisReport } from "./parsers/cpp/clang-frontend.js";
import { validateGeneratedCode } from "./transformation/validate.js";
import { parseJsonWithSchema, TransformationConfigSchema, TransformationTargetSchema, ValidationReportSchema } from "./contracts/index.js";
import { describeError, RunLogger } from "./observability/run-logger.js";
import { assertHighRiskDisposition, refreshBehaviorAuditRegisters, recordAuditDecision, recordAuditDecisions } from "./modernization/audit-register.js";
import {
  runAdvisorMultiEyesReview, assertAdvisorReviewDisposition, recordAdvisorReviewDisposition, loadAdvisorReviewSnapshot,
  type AdvisorReviewStage, type AdvisorReviewInput,
} from "./modernization/advisor-review.js";
import { withWorkspaceRunLock } from "./storage/workspace-lock.js";
import {
  approvePreservationException, assertPreservationExceptionsSettled, proposePreservationException,
  rejectPreservationException, syncPreservationExceptionRegister,
  type PreservationExceptionChangeKind, type PreservationExceptionPhase,
} from "./modernization/preservation-exceptions.js";
import {
  approveTask, completeTask, findApprovedArtifactDigest, initializeWorkspace, loadWorkspace, markCheckDone,
  markCheckPending, startTask, writeWorkspaceArtifact, invalidateTasksFrom, resetInProgressTasks, migrateWorkspace, registerTask,
} from "./workspace/store.js";
import type { WorkflowStepDefinition, WorkspaceTask } from "./workspace/types.js";
import { findUnansweredPreflightFields } from "./workspace/preflight.js";

const APP_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
interface ParsedArgs {
  positionals: string[];
  provider?: string; model?: string; timeoutMs?: number; maxFiles?: number; maxDepth?: number;
  shardSize?: number; concurrency?: number; target?: string; force?: boolean; direction?: "incoming" | "outgoing" | "both";
  actor?: string; comment?: string; compilationDatabase?: string; clang?: string; commandIndex?: number;
  includeFiles?: boolean;
  exceptionPhase?: "phase-a" | "phase-b";
  exceptionChangeKind?: "business-behavior" | "defect-fix" | "security-fix" | "compatibility-change" | "replatform";
  currentBehavior?: string; proposedBehavior?: string; evidence?: string;
  riskIds?: string; uncertaintyIds?: string;
}
function parseArgs(args: string[]): ParsedArgs {
  const parsed: ParsedArgs = { positionals: [] };
  for (let index = 0; index < args.length; index += 1) {
    const current = args[index]!;
    const readValue = (name: string): string => {
      const value = args[index + 1];
      if (!value || value.startsWith("--")) throw new Error("缺少参数值：" + name);
      index += 1; return value;
    };
    if (current === "--direction") {
      const value = readValue(current);
      if (value !== "incoming" && value !== "outgoing" && value !== "both") throw new Error("--direction 必须是 incoming、outgoing 或 both");
      parsed.direction = value;
    } else if (current.startsWith("--direction=")) {
      const value = current.slice("--direction=".length);
      if (value !== "incoming" && value !== "outgoing" && value !== "both") throw new Error("--direction 必须是 incoming、outgoing 或 both");
      parsed.direction = value;
    } else if (current === "--target") parsed.target = readValue(current);
    else if (current.startsWith("--target=")) parsed.target = current.slice("--target=".length);
    else if (current === "--provider") parsed.provider = readValue(current);
    else if (current.startsWith("--provider=")) parsed.provider = current.slice("--provider=".length);
    else if (current === "--model") parsed.model = readValue(current);
    else if (current.startsWith("--model=")) parsed.model = current.slice("--model=".length);
    else if (current === "--actor") parsed.actor = readValue(current);
    else if (current.startsWith("--actor=")) parsed.actor = current.slice("--actor=".length);
    else if (current === "--comment") parsed.comment = readValue(current);
    else if (current.startsWith("--comment=")) parsed.comment = current.slice("--comment=".length);
    else if (current === "--phase") {
      const value = readValue(current);
      if (value !== "phase-a" && value !== "phase-b") throw new Error("--phase 必须是 phase-a 或 phase-b");
      parsed.exceptionPhase = value;
    } else if (current.startsWith("--phase=")) {
      const value = current.slice("--phase=".length);
      if (value !== "phase-a" && value !== "phase-b") throw new Error("--phase 必须是 phase-a 或 phase-b");
      parsed.exceptionPhase = value;
    } else if (current === "--change-kind") {
      const value = readValue(current);
      if (!["business-behavior", "defect-fix", "security-fix", "compatibility-change", "replatform"].includes(value)) {
        throw new Error("未知 --change-kind：" + value);
      }
      parsed.exceptionChangeKind = value as NonNullable<ParsedArgs["exceptionChangeKind"]>;
    } else if (current.startsWith("--change-kind=")) {
      const value = current.slice("--change-kind=".length);
      if (!["business-behavior", "defect-fix", "security-fix", "compatibility-change", "replatform"].includes(value)) {
        throw new Error("未知 --change-kind：" + value);
      }
      parsed.exceptionChangeKind = value as NonNullable<ParsedArgs["exceptionChangeKind"]>;
    } else if (current === "--baseline") parsed.currentBehavior = readValue(current);
    else if (current.startsWith("--baseline=")) parsed.currentBehavior = current.slice("--baseline=".length);
    else if (current === "--proposed") parsed.proposedBehavior = readValue(current);
    else if (current.startsWith("--proposed=")) parsed.proposedBehavior = current.slice("--proposed=".length);
    else if (current === "--evidence") parsed.evidence = readValue(current);
    else if (current.startsWith("--evidence=")) parsed.evidence = current.slice("--evidence=".length);
    else if (current === "--risk-ids") parsed.riskIds = readValue(current);
    else if (current.startsWith("--risk-ids=")) parsed.riskIds = current.slice("--risk-ids=".length);
    else if (current === "--uncertainty-ids") parsed.uncertaintyIds = readValue(current);
    else if (current.startsWith("--uncertainty-ids=")) parsed.uncertaintyIds = current.slice("--uncertainty-ids=".length);
    else if (current === "--compilation-database") parsed.compilationDatabase = readValue(current);
    else if (current.startsWith("--compilation-database=")) parsed.compilationDatabase = current.slice("--compilation-database=".length);
    else if (current === "--clang") parsed.clang = readValue(current);
    else if (current.startsWith("--clang=")) parsed.clang = current.slice("--clang=".length);
    else if (current === "--command-index") {
      const value = Number(readValue(current));
      if (!Number.isInteger(value) || value < 0) throw new Error("--command-index 必须是非负整数");
      parsed.commandIndex = value;
    } else if (current.startsWith("--command-index=")) {
      const value = Number(current.slice("--command-index=".length));
      if (!Number.isInteger(value) || value < 0) throw new Error("--command-index 必须是非负整数");
      parsed.commandIndex = value;
    }
    else if (current === "--timeout-ms") {
      const value = Number(readValue(current));
      if (!Number.isInteger(value)) throw new Error("--timeout-ms 必须是整数");
      parsed.timeoutMs = value;
    } else if (current.startsWith("--timeout-ms=")) {
      const value = Number(current.slice("--timeout-ms=".length));
      if (!Number.isInteger(value)) throw new Error("--timeout-ms 必须是整数");
      parsed.timeoutMs = value;
    } else if (["--max-files", "--max-depth", "--shard-size", "--concurrency"].includes(current)) {
      const value = Number(readValue(current));
      if (!Number.isInteger(value) || value < 1) throw new Error(current + " 必须是正整数");
      if (current === "--max-files") parsed.maxFiles = value;
      else if (current === "--max-depth") parsed.maxDepth = value;
      else if (current === "--shard-size") parsed.shardSize = value;
      else parsed.concurrency = value;
    } else if (["--max-files", "--max-depth", "--shard-size", "--concurrency"].some((name) => current.startsWith(name + "="))) {
      const [name, raw] = current.split("=", 2);
      const value = Number(raw);
      if (!Number.isInteger(value) || value < 1) throw new Error(name + " 必须是正整数");
      if (name === "--max-files") parsed.maxFiles = value;
      else if (name === "--max-depth") parsed.maxDepth = value;
      else if (name === "--shard-size") parsed.shardSize = value;
      else parsed.concurrency = value;
    } else if (current === "--files") parsed.includeFiles = true;
    else if (current === "--force") parsed.force = true;
    else if (current === "--help" || current === "-h") parsed.positionals.push("--help");
    else if (current.startsWith("--")) throw new Error("未知参数：" + current);
    else parsed.positionals.push(current);
  }
  return parsed;
}
function printHelp(): void {
  console.log([
    "遗留系统现代化工具", "",
    "用法：",
    "  npm run dev -- shard <仓库路径>          初始化并完成清点、分片 AST 和关系图",
    "  npm run dev -- graph neighbors|impact <仓库> <节点 ID> [--direction incoming|outgoing|both] [--max-depth N]",
    "  npm run dev -- graph path <仓库> <起点 ID> <终点 ID> [--max-depth N] 查找最短证据路径",
    "  npm run dev -- coverage <仓库路径> [--files] 查看 inventory / AST / graph / SemanticGraph 覆盖率与缺口",
    "  npm run dev -- migrate <仓库路径>        显式升级现有工作区到当前工作流版本",
    "  npm run dev -- semantic <仓库路径>       可选：叠加编译器、LSP、运行时和主机系统证据",
    "  npm run dev -- cpp-semantic <仓库路径> <翻译单元.cpp...> [--compilation-database 路径] [--clang clang++] [--command-index N] 运行 Clang 语义解析",
    "  npm run dev -- business <仓库路径>       审计风险、增量抽取 Business Function 并合并五项 AS-IS 业务 artifacts",
    "  npm run dev -- baseline import <仓库> phase-a|phase-b <run.json> 导入脱敏、版本固定的行为基线",
    "  npm run dev -- baseline compare <仓库> phase-a|phase-b <candidate.json> 执行新旧行为差异比较",
    "  npm run dev -- review advisor business|assessment|plan <仓库路径> 基于当前 artifacts 重新执行 multiple-eyes review",
    "  npm run dev -- review advisor transform <仓库路径> <转换任务 ID> 使用原始输入快照重新执行转换审查",
    "  npm run dev -- approve advisor business|assessment|plan <仓库路径> 记录阶段处置",
    "  npm run dev -- approve advisor transform <仓库路径> <转换任务 ID> 记录任务级处置",
    "  npm run dev -- approve <阶段> <仓库路径> 人工批准 preflight / business / assessment / plan（可选 --actor、--comment）",
    "  npm run dev -- decision risk|uncertainty <ID> <状态> <仓库路径> 更新单条风险 / 不确定性处置",
    "  npm run dev -- decision risk-batch|uncertainty-batch <状态> <仓库路径> --risk-ids|--uncertainty-ids <ID1,ID2,...> 批量处置（每项独立留痕）",
    "  npm run dev -- exception propose <仓库> <Claim-ID> --phase phase-a|phase-b --change-kind <kind> --baseline <当前行为> --proposed <拟议行为> --evidence <文件1,文件2> --actor <审阅人> --comment <理由>",
    "  npm run dev -- exception approve|reject <仓库> <Exception-ID> --actor <审批人> --comment <理由>",
    "  npm run dev -- exception list <仓库> 查看机器可验证的保真例外登记",
    "  npm run dev -- assess <仓库路径>         生成现代化评估",
    "  npm run dev -- plan <仓库路径>           生成迁移计划",
    "  npm run dev -- transform cobol-java <仓库路径> <相对源码路径> 生成受限 Java 数据记录试点",
    "  npm run dev -- transform cpp <仓库路径> <源文件路径...> [--target java|python] 转换 C++ 项目",
    "  C++ 本地 include 依赖必须显式列出；--target 可覆盖 transformation.json 中的默认目标。",
    "  transform cpp 会在存在 compile_commands.json 时附加 Clang 语义分析；无编译数据库时仍是受限 Tree-sitter 试点。",
    "  npm run dev -- status <仓库路径>         查看任务状态",
    "",
    "分片参数：--max-files、--max-depth、--shard-size、--concurrency、--force",
    "模型参数：--provider、--model、--timeout-ms；档位模型可用 <PROVIDER>_MODEL_<PROFILE> 环境变量配置",
    "工作区：<仓库>/.legacy-modernization/",
    "扫描只读；人工审批不等于迁移执行授权。受控执行目前禁用。",
  ].join("\n"));
}
function formatCounts(counts: Record<string, number>): string {
  return Object.entries(counts).map(([name, count]) => name + " " + count).join("、");
}
function printUnparsedSourceWarning(root: string, snapshot: DiscoverySnapshot): void {
  const unparsed = summarizeUnparsedSourceFiles(snapshot);
  if (unparsed.files === 0) return;
  console.log("未纳入 AST 分片的主机 / 结构化源码：" + unparsed.files + " 个（" +
    formatCounts(unparsed.byExtension) + "）");
  console.log("提示：当前 Tree-sitter 语法包不包含这些语言；可执行 npm run dev -- semantic " +
    root + " 生成主机语义证据。");
}
async function readJsonArtifact<T>(root: string, name: string): Promise<T> {
  const content = await readArtifact(root, name);
  if (!content) throw new Error("缺少 .legacy-modernization/" + name + "；请先执行 npm run dev -- shard " + root + "。");
  return JSON.parse(content) as T;
}

async function assertApprovalFresh(
  state: Awaited<ReturnType<typeof loadWorkspace>>, taskId: string, artifactName: string,
): Promise<void> {
  const root = state.context.target.root;
  const task = state.tasks.tasks.find((item) => item.id === taskId);
  const artifact = await readArtifact(root, artifactName);
  const approvalEvidence = task?.checks
    .filter((check) => check.required && check.status === "done")
    .flatMap((check) => check.evidence) ?? [];
  const expected = findApprovedArtifactDigest(approvalEvidence, artifactName);
  if (!artifact || !expected) {
    const stage = taskId === "preflight-review" ? "preflight" : taskId === "assessment-review" ? "assessment" : "plan";
    throw new Error("缺少与当前文件绑定的审批记录。请重新执行 npm run dev -- approve " + stage + " " + root + "。");
  }
  const actual = createHash("sha256").update(artifact).digest("hex");
  if (actual !== expected) {
    throw new Error(artifactName + " 已在审批后发生变化，旧审批已失效。请重新审阅并批准。");
  }
}
function evidenceForStep(step: WorkflowStepDefinition, artifact: string, skillPath: string): Map<string, string[]> {
  const evidence = new Map<string, string[]>();
  for (const check of step.checks) evidence.set(check.id, [artifact, skillPath]);
  return evidence;
}
async function runDeterministicStep(
  root: string,
  state: Awaited<ReturnType<typeof initializeWorkspace>>,
  step: WorkflowStepDefinition,
): Promise<void> {
  const capability = await loadCapabilitySkill(APP_ROOT, step.skill);
  await startTask(state, step.id);
  let artifactName: string;
  switch (step.skill) {
    case "repository-discovery": {
      const snapshot = await scanRepository(root);
      artifactName = "discovery.json";
      await writeWorkspaceArtifact(state, artifactName, JSON.stringify(snapshot, null, 2) + "\n");
      break;
    }
    case "ast-analysis": {
      const snapshot = await readJsonArtifact<DiscoverySnapshot>(root, "discovery.json");
      const ast = await analyzeRepositoryAst(root, snapshot);
      artifactName = "ast.json";
      await writeWorkspaceArtifact(state, artifactName, JSON.stringify(ast, null, 2) + "\n");
      console.log( "AST 已解析：" + ast.parsedFiles + "/" + ast.analyzedFiles +
        (ast.truncated ? "（达到 AST 文件上限）" : ""));
      break;
    }
    case "entity-graph": {
      const snapshot = await readJsonArtifact<DiscoverySnapshot>(root, "discovery.json");
      const ast = await readJsonArtifact<AstSnapshot>(root, "ast.json");
      const graph = buildEntityGraph(snapshot, ast);
      artifactName = "entities.json";
      await writeWorkspaceArtifact(state, artifactName, JSON.stringify(graph, null, 2) + "\n");
      const codeEvidenceGraph = buildCodeEvidenceGraph(graph);
      await writeWorkspaceArtifact(state, "code-evidence-graph.json", JSON.stringify(codeEvidenceGraph, null, 2) + "\n");
      const coverageLedger = buildCoverageLedger(snapshot, ast, graph);
      await writeWorkspaceArtifact(state, "coverage-ledger.json", JSON.stringify(coverageLedger, null, 2) + "\n");
      const semanticQueue = await writeSemanticAnalysisQueue(root, codeEvidenceGraph);
      console.log("语义预分析候选：" + semanticQueue.coverage.emittedCount + "/" + semanticQueue.coverage.candidateCount + "（未调用模型）");
      console.log("统一代码证据图：" + codeEvidenceGraph.coverage.mergedNodes + " 个节点 / " + codeEvidenceGraph.coverage.mergedEdges + " 条关系");
      console.log("实体关系图：" + graph.stats.entities + " 个实体 / " + graph.stats.relations + " 条关系");
      break;
    }
    default:
      throw new Error("没有为以下能力 Skill 注册确定性执行器：" + step.skill);
  }
  const artifactPath = ".legacy-modernization/" + artifactName;
  const checkEvidence = evidenceForStep(step, artifactPath, capability.path);
  for (const check of step.checks) {
    const evidence = checkEvidence.get(check.id);
    if (evidence) await markCheckDone(state, step.id, check.id, evidence);
  }
  const astCoverage = step.skill === "ast-analysis" || step.skill === "entity-graph"
    ? (await readJsonArtifact<AstSnapshot>(root, "ast.json")).coverage : undefined;
  if (astCoverage?.status === "partial") {
    const note = step.skill === "entity-graph"
      ? "实体图继承 AST 覆盖限制；未解析源码不得被解释为不存在依赖。"
      : "AST 覆盖不完整：" + astCoverage.parsedFiles + "/" + astCoverage.discoveredSourceFiles +
        " 个源码文件已成功解析；未解析扩展名：" +
        Object.entries(astCoverage.unsupportedByExtension).map(([ext, count]) => ext + " " + count).join("、");
    await completeTask(state, step.id, { status: "partial", note });
  } else {
    await completeTask(state, step.id);
  }
}
function findStep(workflow: Awaited<ReturnType<typeof loadWorkflowSkill>>, skill: string): WorkflowStepDefinition {
  const step = workflow.steps.find((item) => item.skill === skill);
  if (!step) throw new Error("工作流 Skill 未声明所需能力：" + skill);
  return step;
}
async function runDiscovery(root: string): Promise<void> {
  const workflow = await loadWorkflowSkill(APP_ROOT);
  const state = await initializeWorkspace(root, workflow);
  await invalidateTasksFrom(state, "preflight-review",
    "源码清点、AST 或关系图重新生成，必须重新填写并批准预检。",
    ["BUSINESS_CONTEXT.md", "BUSINESS_LOGIC.md", "BUSINESS_TRACEABILITY.json", "BUSINESS_SCENARIOS.md", "BUSINESS_GAPS.md", "BUSINESS_FUNCTIONS.json", "BUSINESS_FUNCTIONS_REVIEW.md", "BUSINESS_ARTIFACTS.json", "semantic-graph.json", "semantic-analysis-queue.json", "semantic-pre-analysis.json", "SEMANTIC_PREANALYSIS_REVIEW.md", "ASSESSMENT.md", "MODERNIZATION_BRIEF.md"]);
  const logger = new RunLogger(root, { command: "discover", workflowVersion: workflow.version });
  try {
    await logger.emit("run.started", { command: "discover", workflowVersion: workflow.version });
    const steps = workflow.steps.filter((step) =>
      step.enabled !== false && step.mode === "deterministic" && step.skill !== "workspace-bootstrap");
    console.log("执行工作流 " + workflow.name + " v" + workflow.version + " 定义的 " + steps.length + " 个确定性阶段");
    for (const step of steps) {
      await logger.emit("stage.started", { stage: step.id, skill: step.skill, mode: step.mode });
      await runDeterministicStep(root, state, step);
      await logger.emit("stage.completed", { stage: step.id, skill: step.skill });
    }
    const snapshot = await readJsonArtifact<DiscoverySnapshot>(root, "discovery.json");
    const ast = await readJsonArtifact<AstSnapshot>(root, "ast.json");
    const entities = await readJsonArtifact<EntityGraph>(root, "entities.json");
    console.log("仓库：" + snapshot.root);
    console.log("已清点文件：" + snapshot.totalFiles + (snapshot.truncated ? "（达到文件数上限）" : ""));
    console.log("AST 声明数：" + ast.files.reduce((sum, file) => sum + file.symbols.length, 0));
    console.log("不支持的 AST 扩展名：" + (ast.unsupportedExtensions.join("、") || "无"));
    if (ast.coverage) console.log("AST 覆盖状态：" + ast.coverage.status + "；已解析 " +
      ast.coverage.parsedFiles + "/" + ast.coverage.discoveredSourceFiles + " 个源码文件");
    console.log("确定性分析阶段已执行；未调用 AI 提供方。");
    console.log("实体关系图：" + entities.stats.entities + " 个实体 / " + entities.stats.relations + " 条关系");
    printUnparsedSourceWarning(root, snapshot);
    await logger.emit("run.completed", { inventoryFiles: snapshot.totalFiles, inventoryTruncated: snapshot.truncated,
      astFiles: ast.analyzedFiles, graph: entities.stats, logPath: ".legacy-modernization/" + logger.path });
    console.log("运行日志：" + resolve(root, ".legacy-modernization", logger.path));
  } catch (error) {
    await resetInProgressTasks(state, "仓库清点失败；任务状态已恢复，可在修复问题后重试。");
    await logger.emit("run.failed", { error: describeError(error) }, "error").catch(() => undefined);
    throw error;
  } finally { await logger.flush(); }
}

async function runShardedDiscovery(root: string, parsed: ParsedArgs): Promise<void> {
  const workflow = await loadWorkflowSkill(APP_ROOT);
  const state = await initializeWorkspace(root, workflow);
  await invalidateTasksFrom(state, "preflight-review",
    "源码清点、AST 或关系图重新生成，必须重新填写并批准预检。",
    ["BUSINESS_CONTEXT.md", "BUSINESS_LOGIC.md", "BUSINESS_TRACEABILITY.json", "BUSINESS_SCENARIOS.md", "BUSINESS_GAPS.md", "BUSINESS_FUNCTIONS_REVIEW.md", "BUSINESS_ARTIFACTS.json", "semantic-graph.json", "semantic-analysis-queue.json", "semantic-pre-analysis.json", "SEMANTIC_PREANALYSIS_REVIEW.md", "ASSESSMENT.md", "MODERNIZATION_BRIEF.md"]);
  const logger = new RunLogger(root, { command: "shard", workflowVersion: workflow.version });
  try {
    await logger.emit("run.started", {
      command: "shard", workflowVersion: workflow.version,
      maxFiles: parsed.maxFiles ?? 100_000, maxDepth: parsed.maxDepth ?? 24,
      shardSize: parsed.shardSize ?? 500, concurrency: parsed.concurrency ?? 4, force: Boolean(parsed.force),
    });
    const discoveryStep = findStep(workflow, "repository-discovery");
    const discoverySkill = await loadCapabilitySkill(APP_ROOT, discoveryStep.skill);
    await startTask(state, discoveryStep.id);
    await logger.emit("stage.started", { stage: discoveryStep.id, skill: discoveryStep.skill });
    const snapshot = await scanRepository(root, parsed.maxFiles ?? 100_000, parsed.maxDepth ?? 24);
    await writeWorkspaceArtifact(state, "discovery.json", JSON.stringify(snapshot, null, 2) + "\n");
    for (const check of discoveryStep.checks) {
      await markCheckDone(state, discoveryStep.id, check.id,
        [".legacy-modernization/discovery.json", discoverySkill.path]);
    }
    await completeTask(state, discoveryStep.id);
    await logger.emit("stage.completed", { stage: discoveryStep.id, inventoryFiles: snapshot.totalFiles,
      truncated: snapshot.truncated, languages: snapshot.languageCounts });

    const astStep = findStep(workflow, "ast-analysis");
    const astSkill = await loadCapabilitySkill(APP_ROOT, astStep.skill);
    await startTask(state, astStep.id);
    await logger.emit("stage.started", { stage: astStep.id, skill: astStep.skill });
    const result = await runShardedAnalysis(root, snapshot, {
      maxFilesPerShard: parsed.shardSize ?? 500,
      concurrency: parsed.concurrency ?? 4,
      force: Boolean(parsed.force),
    }, logger);
    for (const check of astStep.checks) {
      await markCheckDone(state, astStep.id, check.id,
        [".legacy-modernization/ast.json", ".legacy-modernization/shards/manifest.json", astSkill.path]);
    }
    const astPartial = result.ast.coverage?.status === "partial";
    await completeTask(state, astStep.id, astPartial ? { status: "partial", note: "AST 覆盖不完整：" +
      result.ast.coverage!.parsedFiles + "/" + result.ast.coverage!.discoveredSourceFiles + " 个源码文件已成功解析。" } : {});
    await logger.emit("stage.completed", { stage: astStep.id, astFiles: result.ast.analyzedFiles,
      parsedFiles: result.ast.parsedFiles, cacheHits: result.cacheHits, rebuiltShards: result.rebuiltShards });

    const graphStep = findStep(workflow, "entity-graph");
    const graphSkill = await loadCapabilitySkill(APP_ROOT, graphStep.skill);
    await startTask(state, graphStep.id);
    await logger.emit("stage.started", { stage: graphStep.id, skill: graphStep.skill });
    for (const check of graphStep.checks) {
      await markCheckDone(state, graphStep.id, check.id,
        [".legacy-modernization/entities.json", ".legacy-modernization/shards/portfolio.json", graphSkill.path]);
    }
    await completeTask(state, graphStep.id, astPartial ? { status: "partial", note: "实体图继承 AST 覆盖限制；未解析源码不会被视为无依赖。" } : {});
    await logger.emit("stage.completed", { stage: graphStep.id, graph: result.entities.stats });
    await logger.emit("run.completed", {
      inventoryFiles: snapshot.totalFiles, inventoryTruncated: snapshot.truncated,
      shards: result.manifest.shardCount, sourceFiles: result.manifest.sourceFileCount,
      cacheHits: result.cacheHits, rebuiltShards: result.rebuiltShards,
      crossShardDependencies: (result.portfolio.crossShardDependencies as unknown[]).length,
      logPath: ".legacy-modernization/" + logger.path,
    });
    console.log("已清点：" + snapshot.totalFiles + " 个文件" + (snapshot.truncated ? "（结果已截断）" : ""));
    console.log("分片数：" + result.manifest.shardCount + " | 源码文件：" + result.manifest.sourceFileCount);
    console.log("AST 解析：" + result.ast.parsedFiles + "/" + result.ast.analyzedFiles);
    if (result.ast.coverage) console.log("AST 覆盖状态：" + result.ast.coverage.status +
      "；已发现源码 " + result.ast.coverage.discoveredSourceFiles + "，未支持 " + result.ast.coverage.unsupportedFiles);
    console.log("增量复用：" + result.cacheHits + " 个缓存命中 | " + result.rebuiltShards + " 个重新构建");
    console.log("关系图：" + result.entities.stats.entities + " 个实体 / " + result.entities.stats.relations + " 条关系");
    console.log("跨分片导入依赖：" + (result.portfolio.crossShardDependencies as unknown[]).length);
    console.log("分片清单：" + resolve(root, ".legacy-modernization/shards/manifest.json"));
    console.log("分析汇总：" + resolve(root, ".legacy-modernization/shards/portfolio.json"));
    if (result.manifest.shardCount === 0) {
      console.log("警告：没有可被当前 AST 解析器分片的源码；本次结果只包含文件清点与文件级实体。");
    }
    printUnparsedSourceWarning(root, snapshot);
    console.log("运行日志：" + resolve(root, ".legacy-modernization", logger.path));
  } catch (error) {
    await resetInProgressTasks(state, "分片分析失败；任务状态已恢复，可在修复问题后重试。");
    await logger.emit("run.failed", { error: describeError(error) }, "error").catch(() => undefined);
    throw error;
  } finally { await logger.flush(); }
}
async function runSemantic(root: string): Promise<void> {
  const workflow = await loadWorkflowSkill(APP_ROOT);
  const state = await loadWorkspace(root);
  const snapshot = await readJsonArtifact<DiscoverySnapshot>(root, "discovery.json");
  const ast = await readJsonArtifact<AstSnapshot>(root, "ast.json");
  await assertDiscoveryFresh(root, snapshot);
  const logger = new RunLogger(root, { command: "semantic", workflowVersion: workflow.version });
  try {
    await logger.emit("run.started", {
      command: "semantic", workflowVersion: workflow.version,
      inventoryFiles: snapshot.totalFiles, inventoryTruncated: snapshot.truncated,
      astFiles: ast.analyzedFiles,
    });
    await logger.emit("stage.started", { stage: "semantic-evidence" });
    const graph = await buildSemanticGraph(root, snapshot, ast);
    const entities = await readJsonArtifact<EntityGraph>(root, "entities.json");
    const codeEvidenceGraph = buildCodeEvidenceGraph(entities, graph);
    const coverageLedger = buildCoverageLedger(snapshot, ast, entities, graph);
    await writeWorkspaceArtifact(state, "coverage-ledger.json", JSON.stringify(coverageLedger, null, 2) + "\n");
    const output = JSON.stringify(graph, null, 2) + "\n";
    const artifact = ".legacy-modernization/semantic-graph.json";
    // 新语义证据成功构建后才撤销依赖旧证据的下游审批与产物，避免失败时丢失旧评估。
    await invalidateTasksFrom(state, "business-reverse-engineering",
      "语义证据重新生成；业务 Claim 和来源追踪依赖的输入已变化，必须重新执行并审批业务反向工程。",
      ["BUSINESS_CONTEXT.md", "BUSINESS_LOGIC.md", "BUSINESS_TRACEABILITY.json",
        "BUSINESS_SCENARIOS.md", "BUSINESS_GAPS.md", "BUSINESS_FUNCTIONS.json", "BUSINESS_FUNCTIONS_REVIEW.md", "BUSINESS_ARTIFACTS.json", "semantic-analysis-queue.json", "semantic-pre-analysis.json", "SEMANTIC_PREANALYSIS_REVIEW.md",
        "ASSESSMENT.md", "MODERNIZATION_BRIEF.md"]);
    await writeWorkspaceArtifact(state, "semantic-graph.json", output);
    await writeWorkspaceArtifact(state, "code-evidence-graph.json", JSON.stringify(codeEvidenceGraph, null, 2) + "\n");
    const semanticQueue = await writeSemanticAnalysisQueue(root, codeEvidenceGraph);
    await logger.emit("semantic.queue.generated", { ...semanticQueue.coverage, artifact: ".legacy-modernization/semantic-analysis-queue.json" });
    await logger.emit("artifact.written", {
      artifact, nodes: graph.stats.nodes, edges: graph.stats.edges,
      cobolFindings: graph.cobolFindings.length,
      unresolved: graph.unresolved.length,
      evidence: graph.coverage.evidenceCounts,
    });
    await logger.emit("stage.completed", { stage: "semantic-evidence", artifact });
    await logger.emit("run.completed", { artifact, logPath: ".legacy-modernization/" + logger.path });
    console.log("语义证据图：" + graph.stats.nodes + " 个节点 / " + graph.stats.edges + " 条关系");
    console.log("统一代码证据图：" + codeEvidenceGraph.coverage.mergedNodes + " 个节点 / " + codeEvidenceGraph.coverage.mergedEdges + " 条关系");
    console.log("编译器 / LSP 关系：" + graph.coverage.compilerLspEdges);
    console.log("运行时轨迹：" + graph.coverage.runtimeSpans);
    console.log("COBOL 业务规则候选：" + graph.cobolFindings.length);
    console.log("未解析证据：" + graph.unresolved.length);
    console.log("产物：" + resolve(root, ".legacy-modernization/semantic-graph.json"));
    console.log("运行日志：" + resolve(root, ".legacy-modernization", logger.path));
  } catch (error) {
    await logger.emit("run.failed", { error: describeError(error) }, "error").catch(() => undefined);
    throw error;
  } finally {
    await logger.flush();
  }
}
async function assertBusinessApprovalFresh(
  state: Awaited<ReturnType<typeof loadWorkspace>>,
  root: string,
): Promise<void> {
  await verifyBusinessArtifacts(root);
  await assertApprovalFresh(state, "business-reverse-engineering-review", "BUSINESS_ARTIFACTS.json");
  const reviewTask = state.tasks.tasks.find((task) => task.id === "business-reverse-engineering-review");
  const evidence = reviewTask?.checks.flatMap((check) => check.evidence) ?? [];
  await verifyLegacyHazards(root);
  for (const name of ["RISK_REGISTER.json", "UNCERTAINTY_REGISTER.json", "PRESERVATION_EXCEPTIONS.json", "LEGACY_HAZARDS.json"]) {
    const expected = findApprovedArtifactDigest(evidence, name);
    const content = await readArtifact(root, name);
    if (!content || !expected || createHash("sha256").update(content).digest("hex") !== expected) {
      throw new Error(name + " 在业务人工审批后发生变化或未被绑定；请重新审核并执行 approve business。");
    }
  }
}

async function loadAdvisorInputs(root: string, names: string[]): Promise<AdvisorReviewInput[]> {
  const inputs: AdvisorReviewInput[] = [];
  for (const name of names) {
    const content = await readArtifact(root, name);
    if (content !== undefined) inputs.push({ path: ".legacy-modernization/" + name, content });
  }
  return inputs;
}

async function rerunAdvisorReview(
  root: string, stage: AdvisorReviewStage, transformTaskId?: string,
): Promise<void> {
  const state = await loadWorkspace(root);
  if (stage === "transform") {
    if (!transformTaskId || !/^transform-(?:cobol-java|cpp-java|cpp-python)-[a-f0-9]{10}$/.test(transformTaskId)) {
      throw new Error("review advisor transform 必须提供有效的转换任务 ID，例如 transform-cobol-java-0123456789。");
    }
    if (!state.tasks.tasks.some((task) => task.id === transformTaskId)) {
      throw new Error("工作区中不存在转换任务：" + transformTaskId);
    }
    const runKey = transformTaskId.slice("transform-".length);
    const inputs = await loadAdvisorReviewSnapshot(
      root, "transformation/runs/" + runKey + "/advisor-review-inputs.json", transformTaskId,
    );
    const workerModel = process.env.ADVISOR_WORKER_MODEL?.trim() || loadConfig().model;
    const review = await runAdvisorMultiEyesReview(
      root, state.context.workspaceId, "transform", workerModel, inputs, transformTaskId,
    );
    const reviewPath = ".legacy-modernization/advisor-reviews/transform/" + transformTaskId + "/review.json";
    const latest = await loadWorkspace(root);
    const task = latest.tasks.tasks.find((item) => item.id === transformTaskId);
    if (!task) throw new Error("工作区中不存在转换任务：" + transformTaskId);
    // 旧工作区中的 Transform 任务可能还没有独立的处置检查项；不伪造旧检查项。
    if (task.checks.some((check) => check.id === "advisor-disposition-approved")) {
      const completionStatus = task.status === "blocked" ? "blocked" : "partial";
      if (review.decisionRequired) {
        await markCheckPending(latest, transformTaskId, "advisor-disposition-approved",
          "Transform Advisor 报告已更新；旧人工处置因报告摘要变化而失效。");
      } else {
        await markCheckDone(latest, transformTaskId, "advisor-disposition-approved",
          [reviewPath, review.reviewId, "decisionRequired=false"]);
        await completeTask(await loadWorkspace(root), transformTaskId, {
          status: completionStatus, note: "最新 Transform Advisor 审查没有待人工处置项。",
        });
      }
    }
    console.log("Transform Advisor review 已重新生成：" + review.status);
    console.log("审查视角：" + review.profiles.join(", "));
    console.log(review.decisionRequired
      ? "当前报告需要人工处置：npm run dev -- approve advisor transform " + root + " " + transformTaskId + " --actor <审阅人> --comment <处置理由>"
      : "本轮审查未触发额外人工处置条件。");
    return;
  }
  const names: Record<AdvisorReviewStage, string[]> = {
    business: [
      "BUSINESS_CONTEXT.md", "BUSINESS_LOGIC.md", "BUSINESS_TRACEABILITY.json",
      "BUSINESS_SCENARIOS.md", "BUSINESS_GAPS.md", "BUSINESS_FUNCTIONS_REVIEW.md", "BUSINESS_ARTIFACTS.json", "LEGACY_HAZARDS.json",
      "RISK_REGISTER.json", "UNCERTAINTY_REGISTER.json", "PRESERVATION_EXCEPTIONS.json",
    ],
    assessment: [
      "ASSESSMENT.md", "BUSINESS_CONTEXT.md", "BUSINESS_LOGIC.md",
      "BUSINESS_TRACEABILITY.json", "BUSINESS_GAPS.md", "RISK_REGISTER.json", "UNCERTAINTY_REGISTER.json", "PRESERVATION_EXCEPTIONS.json",
    ],
    plan: [
      "MODERNIZATION_BRIEF.md", "ASSESSMENT.md", "BUSINESS_LOGIC.md",
      "BUSINESS_TRACEABILITY.json", "BUSINESS_SCENARIOS.md", "RISK_REGISTER.json", "UNCERTAINTY_REGISTER.json", "PRESERVATION_EXCEPTIONS.json",
    ],
    transform: [],
  };
  const inputs = await loadAdvisorInputs(root, names[stage]);
  if (!inputs.length) throw new Error("没有可供 Advisor 审查的阶段 artifacts：" + stage);
  const workerModel = process.env.ADVISOR_WORKER_MODEL?.trim() || loadConfig().model;
  const review = await runAdvisorMultiEyesReview(root, state.context.workspaceId, stage, workerModel, inputs);
  console.log("Advisor review 已重新生成：" + stage + " / " + review.status);
  console.log("审查视角：" + review.profiles.join(", "));
  console.log(review.decisionRequired
    ? "当前报告需要人工处置：npm run dev -- approve advisor " + stage + " " + root + " --actor <审阅人> --comment <处置理由>"
    : "本轮审查未触发额外人工处置条件；仍需执行对应阶段的普通人工审批。");
}

async function runBusinessReverseEngineering(
  root: string, providerName?: string, model?: string, timeoutMs?: number,
): Promise<void> {
  const workflow = await loadWorkflowSkill(APP_ROOT);
  const step = findStep(workflow, "business-reverse-engineering");
  const state = await loadWorkspace(root);
  const snapshot = await readJsonArtifact<DiscoverySnapshot>(root, "discovery.json");
  const ast = await readJsonArtifact<AstSnapshot>(root, "ast.json");
  const entities = await readJsonArtifact<EntityGraph>(root, "entities.json");
  await assertDiscoveryFresh(root, snapshot);
  await assertApprovalFresh(state, "preflight-review", "PREFLIGHT.md");
  const semanticRaw = await readArtifact(root, "semantic-graph.json");
  const semanticGraph = semanticRaw ? JSON.parse(semanticRaw) as SemanticGraph : undefined;
  const skill = await loadCapabilitySkill(APP_ROOT, step.skill);
  const config = loadConfig({
    ...(providerName ? { provider: providerName } : {}),
    ...(model ? { model } : {}),
    ...(timeoutMs !== undefined ? { timeoutMs } : {}),
  });
  const routing = await loadAgentRouting(root);
  const resolveAgent = createAgentResolver(config, routing, step.skill, model);
  const execution = resolveAgent("business.reverse-engineering");
  const stageConfig = {
    ...config,
    provider: execution.selection.provider,
    model: execution.selection.model,
    timeoutMs: execution.selection.timeoutMs,
  };
  const logger = new RunLogger(root, { command: "business", workflowVersion: workflow.version });
  const startedAt = Date.now();
  try {
    await logger.emit("run.started", {
      command: "business",
      skill: step.skill,
      provider: execution.selection.provider,
      model: execution.selection.model,
      modelProfile: execution.selection.profile,
      modelSource: execution.selection.modelSource,
      inventoryFiles: snapshot.totalFiles,
      inventoryTruncated: snapshot.truncated,
      astFiles: ast.analyzedFiles,
      graph: entities.stats,
    });
    await logger.emit("stage.started", { stage: step.id, skill: step.skill });
    // 先持有任务租约再执行可能持续很久的模型调用；生成前撤销旧审批和下游产物。
    await invalidateTasksFrom(state, step.id,
      "业务反向工程产物重新生成；必须重新审核并重新评估现代化路径。",
      ["BUSINESS_CONTEXT.md", "BUSINESS_LOGIC.md", "BUSINESS_TRACEABILITY.json",
        "BUSINESS_SCENARIOS.md", "BUSINESS_GAPS.md", "BUSINESS_FUNCTIONS.json", "BUSINESS_FUNCTIONS_REVIEW.md",
        "BUSINESS_ARTIFACTS.json", "LEGACY_HAZARDS.json", "LEGACY_HAZARDS.md",
        "semantic-pre-analysis.json", "SEMANTIC_PREANALYSIS_REVIEW.md", "RISK_REGISTER.json", "UNCERTAINTY_REGISTER.json", "PRESERVATION_EXCEPTIONS.json", "ASSESSMENT.md", "MODERNIZATION_BRIEF.md"]);
    await startTask(state, step.id);
    const semanticQueueRaw = await readArtifact(root, "semantic-analysis-queue.json");
    if (semanticQueueRaw) {
      try {
        const semanticQueue = JSON.parse(semanticQueueRaw) as SemanticAnalysisQueue;
        const economySelection = resolveAgentSelection(config, routing, step.skill, "semantic.pre-analysis");
        const economyConfigured = economySelection.modelSource === "profile" || economySelection.modelSource === "env";
        const enabled = process.env.SEMANTIC_PREANALYSIS_ENABLED?.trim().toLowerCase() !== "false" && economyConfigured;
        const preAnalysis = await runSemanticPreAnalysis(
          root, semanticQueue, createAgentProvider(economySelection.provider), economySelection, { enabled },
        );
        await writeWorkspaceArtifact(state, "SEMANTIC_PREANALYSIS_REVIEW.md", renderSemanticPreAnalysisReview(semanticQueue, preAnalysis));
        await logger.emit("semantic.pre-analysis.completed", {
          ...preAnalysis.coverage, status: preAnalysis.status, provider: preAnalysis.provider,
          model: preAnalysis.model, usage: preAnalysis.usage,
          artifact: ".legacy-modernization/semantic-pre-analysis.json",
        }, preAnalysis.status === "partial" ? "warn" : "info");
        console.log("低成本语义预分析：" + preAnalysis.coverage.completedPackets + " 已完成 / " +
          preAnalysis.coverage.cacheHits + " 缓存命中 / " + preAnalysis.coverage.failedPackets +
          " 失败；状态 " + preAnalysis.status);
      } catch (error) {
        await logger.emit("semantic.pre-analysis.failed", {
          error: describeError(error), fallback: "继续使用确定性静态证据和 unknown，不阻断业务反向工程。",
        }, "warn");
      }
    } else {
      await logger.emit("semantic.pre-analysis.skipped", { reason: "semantic-analysis-queue.json 不存在" }, "warn");
    }
    const hazards = await analyzeLegacyHazards(root, snapshot, ast, entities, semanticGraph);
    await logger.emit("legacy.hazards.generated", {
      findings: hazards.summary.findings,
      byCategory: hazards.summary.byCategory,
      coverage: hazards.coverage,
      artifact: ".legacy-modernization/LEGACY_HAZARDS.json",
    }, hazards.summary.findings ? "warn" : "info");
    console.log("正在从固定版本的源码、静态图、遗留风险审计和可用语义证据恢复 AS-IS 业务行为...");
    const result = await createBusinessReverseEngineeringArtifacts(
      root, snapshot, ast, entities, execution.provider, stageConfig, semanticGraph, routing.maxParallelAgents,
    );
    await writeWorkspaceArtifact(state, "BUSINESS_FUNCTIONS.json", result.functionManifestText);
    await writeWorkspaceArtifact(state, "BUSINESS_FUNCTIONS_REVIEW.md", result.functionReviewText);
    for (const name of [
      "BUSINESS_CONTEXT.md", "BUSINESS_LOGIC.md", "BUSINESS_TRACEABILITY.json",
      "BUSINESS_SCENARIOS.md", "BUSINESS_GAPS.md",
    ] as const) {
      await writeWorkspaceArtifact(state, name, result.artifacts[name]);
      const checkId = name === "BUSINESS_CONTEXT.md" ? "business-context-written"
        : name === "BUSINESS_LOGIC.md" ? "business-logic-written"
        : name === "BUSINESS_TRACEABILITY.json" ? "business-traceability-written"
        : name === "BUSINESS_SCENARIOS.md" ? "business-scenarios-written"
        : "business-gaps-written";
      const evidence = [".legacy-modernization/" + name, skill.path];
      if (name === "BUSINESS_TRACEABILITY.json") evidence.push(
        ".legacy-modernization/BUSINESS_FUNCTIONS.json", ".legacy-modernization/BUSINESS_FUNCTIONS_REVIEW.md");
      await markCheckDone(state, step.id, checkId, evidence);
    }
    const manifestText = JSON.stringify(result.manifest, null, 2) + "\n";
    await writeWorkspaceArtifact(state, "BUSINESS_ARTIFACTS.json", manifestText);
    await syncPreservationExceptionRegister(
      root, result.manifest.sourceRevision, createHash("sha256").update(manifestText).digest("hex"),
    );
    await markCheckDone(state, step.id, "preservation-exceptions-register-written",
      [".legacy-modernization/PRESERVATION_EXCEPTIONS.json"]);
    const audit = await refreshBehaviorAuditRegisters(root);
    await markCheckDone(state, step.id, "risk-register-written", [audit.riskPath, ".legacy-modernization/LEGACY_HAZARDS.json"]);
    await markCheckDone(state, step.id, "uncertainty-register-written", [audit.uncertaintyPath]);
    const advisorInputs = await loadAdvisorInputs(root, [
      "BUSINESS_CONTEXT.md", "BUSINESS_LOGIC.md", "BUSINESS_TRACEABILITY.json",
      "BUSINESS_SCENARIOS.md", "BUSINESS_GAPS.md", "BUSINESS_FUNCTIONS_REVIEW.md", "BUSINESS_ARTIFACTS.json",
      "SEMANTIC_PREANALYSIS_REVIEW.md", "RISK_REGISTER.json", "UNCERTAINTY_REGISTER.json", "PRESERVATION_EXCEPTIONS.json", "LEGACY_HAZARDS.json",
    ]);
    const advisor = await runAdvisorMultiEyesReview(
      root, state.context.workspaceId, "business", stageConfig.model, advisorInputs,
    );
    const advisorPath = ".legacy-modernization/advisor-reviews/business.json";
    await markCheckDone(state, step.id, "advisor-review-recorded", [advisorPath, advisor.reviewId]);
    await logger.emit("advisor.review.recorded", {
      stage: "business", status: advisor.status, profiles: advisor.profiles,
      decisionRequired: advisor.decisionRequired, decisionReasons: advisor.decisionReasons,
    }, advisor.decisionRequired ? "warn" : "info");
    await logger.emit("audit.registers.generated", {
      risks: audit.risks, uncertainties: audit.uncertainties,
      riskPath: audit.riskPath, uncertaintyPath: audit.uncertaintyPath,
    });
    await completeTask(state, step.id, result.manifest.coverage.status === "partial"
      ? {
          status: "partial",
          note: "业务反向工程输入存在抽样或覆盖限制；请在审批时检查 BUSINESS_ARTIFACTS.json 的 coverage 和 BUSINESS_GAPS.md。",
        }
      : {});
    await logger.emit("artifact.written", {
      artifacts: [...Object.keys(result.artifacts), "BUSINESS_FUNCTIONS.json", "BUSINESS_FUNCTIONS_REVIEW.md"],
      manifest: ".legacy-modernization/BUSINESS_ARTIFACTS.json",
      analysisFingerprint: result.manifest.analysisFingerprint,
      sourceRevision: result.manifest.sourceRevision,
      coverage: JSON.parse(result.artifacts["BUSINESS_TRACEABILITY.json"]).inventory,
    });
    await logger.emit("stage.completed", { stage: step.id });
    await logger.emit("run.completed", { durationMs: Date.now() - startedAt,
      logPath: ".legacy-modernization/" + logger.path });
    console.log("五项业务 artifacts 已生成并通过结构校验；覆盖状态：" + result.manifest.coverage.status);
    console.log("Business Function 增量抽取：" + result.functionManifest.stats.units + " 个单元，" +
      result.functionManifest.stats.generated + " 新抽取，" + result.functionManifest.stats.reused +
      " 复用，" + result.functionManifest.stats.skippedLarge + " 超长未抽取，" +
      result.functionManifest.stats.removed + " 删除/重命名候选；索引 BUSINESS_FUNCTIONS.json。");
    if (result.manifest.coverage.status === "partial") {
      console.log("注意：本次模型上下文或静态证据存在抽样限制，不能将结果视为全量业务理解。请先检查 BUSINESS_ARTIFACTS.json 和 BUSINESS_GAPS.md。");
    }
    console.log("请审阅后执行 npm run dev -- approve business " + root + "。");
    console.log("运行日志：" + resolve(root, ".legacy-modernization", logger.path));
  } catch (error) {
    await resetInProgressTasks(state, "业务反向工程未完成；任务状态已恢复，可在修复输入或模型输出后重试。");
    await logger.emit("run.failed", { error: describeError(error) }, "error").catch(() => undefined);
    throw error;
  } finally {
    await logger.flush();
  }
}

async function runAssessment(root: string, providerName?: string, model?: string, timeoutMs?: number): Promise<void> {
  const workflow = await loadWorkflowSkill(APP_ROOT);
  const step = findStep(workflow, "modernization-assessment");
  const state = await loadWorkspace(root);
  const snapshot = await readJsonArtifact<DiscoverySnapshot>(root, "discovery.json");
  const ast = await readJsonArtifact<AstSnapshot>(root, "ast.json");
  const entities = await readJsonArtifact<EntityGraph>(root, "entities.json");
  await assertDiscoveryFresh(root, snapshot);
  await assertApprovalFresh(state, "preflight-review", "PREFLIGHT.md");
  await assertBusinessApprovalFresh(state, root);
  await assertAdvisorReviewDisposition(root, "business");
  await invalidateTasksFrom(state, "assessment",
    "评估重新生成，必须重新审阅评估并重新批准计划。",
    ["ASSESSMENT.md", "MODERNIZATION_BRIEF.md"]);
  const semanticText = await readArtifact(root, "semantic-graph.json");
  const semanticGraph = semanticText ? JSON.parse(semanticText) as SemanticGraph : undefined;
  const assessmentSkill = await loadCapabilitySkill(APP_ROOT, step.skill);
  const config = loadConfig({
    ...(providerName ? { provider: providerName } : {}), ...(model ? { model } : {}),
    ...(timeoutMs !== undefined ? { timeoutMs } : {}),
  });
  const routing = await loadAgentRouting(root);
  const resolveAgent = createAgentResolver(config, routing, step.skill, model);
  const synthesis = resolveAgent("assessment.synthesis");
  const stageConfig = { ...config, provider: synthesis.selection.provider,
    model: synthesis.selection.model, timeoutMs: synthesis.selection.timeoutMs };
  const logger = new RunLogger(root, { command: "assess", workflowVersion: workflow.version });
  const startedAt = Date.now();
  try {
    await startTask(state, step.id);
    await logger.emit("run.started", { command: "assess", skill: step.skill,
      provider: synthesis.selection.provider, model: synthesis.selection.model,
      modelProfile: synthesis.selection.profile, modelSource: synthesis.selection.modelSource,
      inventoryFiles: snapshot.totalFiles,
      inventoryTruncated: snapshot.truncated, astFiles: ast.analyzedFiles, graph: entities.stats });
    await logger.emit("stage.started", { stage: step.id, skill: step.skill,
      specialistCount: 4, maxParallelAgents: routing.maxParallelAgents });
    console.log("正在使用 " + synthesis.selection.provider + "/" +
      synthesis.selection.model + "，隔离专家子代理执行中...");
    const result = await createAssessment(root, snapshot, ast, entities, workflow.body, assessmentSkill.body,
      synthesis.provider, stageConfig, {
        resolveAgent, logger, maxParallelAgents: routing.maxParallelAgents,
        maxSummaryChars: routing.maxSummaryChars,
        ...(semanticGraph ? { semanticGraph } : {}),
      });
    const artifact = ".legacy-modernization/ASSESSMENT.md";
    await writeWorkspaceArtifact(state, "ASSESSMENT.md", result);
    const advisorInputs = await loadAdvisorInputs(root, [
      "ASSESSMENT.md", "BUSINESS_CONTEXT.md", "BUSINESS_LOGIC.md",
      "BUSINESS_TRACEABILITY.json", "BUSINESS_GAPS.md", "RISK_REGISTER.json", "UNCERTAINTY_REGISTER.json", "PRESERVATION_EXCEPTIONS.json",
    ]);
    const advisor = await runAdvisorMultiEyesReview(
      root, state.context.workspaceId, "assessment", stageConfig.model, advisorInputs,
    );
    const advisorPath = ".legacy-modernization/advisor-reviews/assessment.json";
    for (const check of step.checks) {
      await markCheckDone(state, step.id, check.id,
        check.id === "advisor-review-recorded" ? [advisorPath, advisor.reviewId] : [artifact, assessmentSkill.path]);
    }
    await logger.emit("advisor.review.recorded", {
      stage: "assessment", status: advisor.status, profiles: advisor.profiles,
      decisionRequired: advisor.decisionRequired, decisionReasons: advisor.decisionReasons,
    }, advisor.decisionRequired ? "warn" : "info");
    await completeTask(state, step.id);
    await logger.emit("artifact.written", { artifact, sha256: createHash("sha256").update(result).digest("hex"),
      bytes: Buffer.byteLength(result, "utf8") });
    await logger.emit("stage.completed", { stage: step.id, artifact });
    await logger.emit("run.completed", { artifact, durationMs: Date.now() - startedAt,
      logPath: ".legacy-modernization/" + logger.path });
    console.log("评估已生成。请审阅后执行 npm run dev -- approve assessment " + root + "。");
    console.log("运行日志：" + resolve(root, ".legacy-modernization", logger.path));
  } catch (error) {
    await resetInProgressTasks(state, "评估执行失败；任务状态已恢复，可在修复问题后重试。");
    await logger.emit("run.failed", { error: describeError(error) }, "error").catch(() => undefined);
    throw error;
  } finally { await logger.flush(); }
}
async function recordApproval(
  root: string, target: string, options: { actor?: string | undefined; comment?: string | undefined } = {},
): Promise<void> {
  const taskId = target === "preflight" ? "preflight-review"
    : target === "business" ? "business-reverse-engineering-review"
    : target === "assessment" ? "assessment-review"
    : target === "plan" ? "migration-plan-review" : undefined;
  if (!taskId) throw new Error("审批阶段必须为 preflight、business、assessment 或 plan");
  if (target !== "preflight") await assertAdvisorReviewDisposition(root, target as AdvisorReviewStage);
  const workflow = await loadWorkflowSkill(APP_ROOT);
  const logger = new RunLogger(root, { command: "approve", workflowVersion: workflow.version });
  const startedAt = Date.now();
  try {
    await logger.emit("run.started", { command: "approve", target, workflowVersion: workflow.version });
    const state = await loadWorkspace(root);
    const artifactName = target === "preflight" ? "PREFLIGHT.md"
      : target === "business" ? "BUSINESS_ARTIFACTS.json"
      : target === "assessment" ? "ASSESSMENT.md" : "MODERNIZATION_BRIEF.md";
    const artifact = await readArtifact(root, artifactName);
    if (!artifact) throw new Error("无法审批：.legacy-modernization/" + artifactName + " 不存在。");
    if (target === "business") {
      await assertHighRiskDisposition(root);
      await verifyLegacyHazards(root);
      await assertPreservationExceptionsSettled(root);
      const verified = await verifyBusinessArtifacts(root);
      if (!verified.manifest.artifactDigests["BUSINESS_FUNCTIONS.json"] ||
          !verified.manifest.artifactDigests["BUSINESS_CONTEXT.md"] ||
          !verified.manifest.artifactDigests["BUSINESS_LOGIC.md"] ||
          !verified.manifest.artifactDigests["BUSINESS_TRACEABILITY.json"] ||
          !verified.manifest.artifactDigests["BUSINESS_SCENARIOS.md"] ||
          !verified.manifest.artifactDigests["BUSINESS_GAPS.md"]) {
        throw new Error("业务 artifacts manifest 不完整，不能审批。");
      }
    }
    if (target === "preflight") {
      const unanswered = findUnansweredPreflightFields(artifact);
      if (unanswered.length) {
        throw new Error("无法批准 PREFLIGHT.md；请先填写所有未回答字段（剩余 " +
          unanswered.length + " 项）。");
      }
    }
    const actor = options.actor?.trim() || "not-provided-by-cli";
    const comment = options.comment?.trim();
    const skill = await loadCapabilitySkill(APP_ROOT, "human-review");
    const digest = createHash("sha256").update(artifact).digest("hex");
    const artifactBytes = Buffer.byteLength(artifact, "utf8");
    await logger.emit("approval.review.started", {
      target, taskId, artifact: ".legacy-modernization/" + artifactName,
      artifactSha256: digest, artifactBytes, actor,
      ...(comment ? { comment } : {}),
    });
    const businessDigestEvidence = target === "business"
      ? "；五项业务 artifacts 已分别核对 SHA-256：" +
        Object.entries((await verifyBusinessArtifacts(root)).artifactDigests).map(([name, hash]) => name + "=" + hash).join("，") +
        "；风险与不确定性登记摘要：" +
        (await Promise.all(["RISK_REGISTER.json", "UNCERTAINTY_REGISTER.json", "PRESERVATION_EXCEPTIONS.json", "LEGACY_HAZARDS.json"].map(async (name) => {
          const content = await readArtifact(root, name);
          if (!content) throw new Error("缺少 " + name + "，不能批准业务理解。");
          return " .legacy-modernization/" + name + " sha256:" + createHash("sha256").update(content).digest("hex");
        }))).join("；")
      : "";
    const evidence = ".legacy-modernization/" + artifactName + " sha256:" + digest +
      "；已使用 " + skill.name + " 完成人工审阅。" + businessDigestEvidence;
    await approveTask(state, taskId, evidence);
    await logger.emit("approval.recorded", {
      target, taskId, artifact: ".legacy-modernization/" + artifactName,
      artifactSha256: digest, artifactBytes, evidence, actor,
      ...(comment ? { comment } : {}),
    });
    await logger.emit("run.completed", { target, taskId, durationMs: Date.now() - startedAt });
    console.log("已记录人工审批：" + artifactName + "。");
    console.log("运行日志：" + resolve(root, ".legacy-modernization", logger.path));
  } catch (error) {
    await logger.emit("run.failed", { target, taskId, error: describeError(error) }, "error").catch(() => undefined);
    throw error;
  } finally { await logger.flush(); }
}

async function runPlan(root: string, providerName?: string, model?: string, timeoutMs?: number): Promise<void> {
  const workflow = await loadWorkflowSkill(APP_ROOT);
  const step = findStep(workflow, "migration-planning");
  const state = await loadWorkspace(root);
  const snapshot = await readJsonArtifact<DiscoverySnapshot>(root, "discovery.json");
  const ast = await readJsonArtifact<AstSnapshot>(root, "ast.json");
  const entities = await readJsonArtifact<EntityGraph>(root, "entities.json");
  await assertDiscoveryFresh(root, snapshot);
  await assertApprovalFresh(state, "assessment-review", "ASSESSMENT.md");
  await assertBusinessApprovalFresh(state, root);
  await assertAdvisorReviewDisposition(root, "business");
  await assertAdvisorReviewDisposition(root, "assessment");
  await invalidateTasksFrom(state, "migration-planning",
    "迁移计划重新生成，必须重新审阅并批准。",
    ["MODERNIZATION_BRIEF.md"]);
  const semanticText = await readArtifact(root, "semantic-graph.json");
  const semanticGraph = semanticText ? JSON.parse(semanticText) as SemanticGraph : undefined;
  const assessment = await readArtifact(root, "ASSESSMENT.md");
  if (!assessment) throw new Error("评估产物不存在。");
  const planningSkill = await loadCapabilitySkill(APP_ROOT, step.skill);
  const config = loadConfig({
    ...(providerName ? { provider: providerName } : {}), ...(model ? { model } : {}),
    ...(timeoutMs !== undefined ? { timeoutMs } : {}),
  });
  const routing = await loadAgentRouting(root);
  const resolveAgent = createAgentResolver(config, routing, step.skill, model);
  const synthesis = resolveAgent("planning.synthesis");
  const stageConfig = { ...config, provider: synthesis.selection.provider,
    model: synthesis.selection.model, timeoutMs: synthesis.selection.timeoutMs };
  const logger = new RunLogger(root, { command: "plan", workflowVersion: workflow.version });
  const startedAt = Date.now();
  try {
    await startTask(state, step.id);
    await logger.emit("run.started", { command: "plan", skill: step.skill,
      provider: synthesis.selection.provider, model: synthesis.selection.model,
      modelProfile: synthesis.selection.profile, modelSource: synthesis.selection.modelSource,
      inventoryFiles: snapshot.totalFiles,
      inventoryTruncated: snapshot.truncated, astFiles: ast.analyzedFiles, graph: entities.stats });
    await logger.emit("stage.started", { stage: step.id, skill: step.skill,
      specialistCount: 3, maxParallelAgents: routing.maxParallelAgents });
    console.log("正在使用 " + synthesis.selection.provider + "/" +
      synthesis.selection.model + "，隔离专家子代理执行中...");
    const result = await createMigrationPlan(root, snapshot, ast, entities, assessment,
      workflow.body, planningSkill.body, synthesis.provider, stageConfig, {
        resolveAgent, logger, maxParallelAgents: routing.maxParallelAgents,
        maxSummaryChars: routing.maxSummaryChars,
        ...(semanticGraph ? { semanticGraph } : {}),
      });
    const artifact = ".legacy-modernization/MODERNIZATION_BRIEF.md";
    await writeWorkspaceArtifact(state, "MODERNIZATION_BRIEF.md", result);
    const advisorInputs = await loadAdvisorInputs(root, [
      "MODERNIZATION_BRIEF.md", "ASSESSMENT.md", "BUSINESS_LOGIC.md",
      "BUSINESS_TRACEABILITY.json", "BUSINESS_SCENARIOS.md", "RISK_REGISTER.json", "UNCERTAINTY_REGISTER.json", "PRESERVATION_EXCEPTIONS.json",
      "PRESERVATION_EXCEPTIONS.json",
    ]);
    const advisor = await runAdvisorMultiEyesReview(
      root, state.context.workspaceId, "plan", stageConfig.model, advisorInputs,
    );
    const advisorPath = ".legacy-modernization/advisor-reviews/plan.json";
    for (const check of step.checks) {
      await markCheckDone(state, step.id, check.id,
        check.id === "advisor-review-recorded" ? [advisorPath, advisor.reviewId] : [artifact, planningSkill.path]);
    }
    await logger.emit("advisor.review.recorded", {
      stage: "plan", status: advisor.status, profiles: advisor.profiles,
      decisionRequired: advisor.decisionRequired, decisionReasons: advisor.decisionReasons,
    }, advisor.decisionRequired ? "warn" : "info");
    await completeTask(state, step.id);
    await logger.emit("artifact.written", { artifact, sha256: createHash("sha256").update(result).digest("hex"),
      bytes: Buffer.byteLength(result, "utf8") });
    await logger.emit("stage.completed", { stage: step.id, artifact });
    await logger.emit("run.completed", { artifact, durationMs: Date.now() - startedAt,
      logPath: ".legacy-modernization/" + logger.path });
    console.log("迁移计划已生成。请审阅后执行 npm run dev -- approve plan " + root + "。");
    console.log("运行日志：" + resolve(root, ".legacy-modernization", logger.path));
  } catch (error) {
    await resetInProgressTasks(state, "计划生成失败；任务状态已恢复，可在修复问题后重试。");
    await logger.emit("run.failed", { error: describeError(error) }, "error").catch(() => undefined);
    throw error;
  } finally { await logger.flush(); }
}
async function runTransform(
  root: string, mode: string, sourceArguments: string[], targetOverride?: string,
  clangOptions: { compilationDatabase?: string; clang?: string; commandIndex?: number } = {},
): Promise<void> {
  const isCobol = mode === "cobol-java";
  const isCpp = mode === "cpp" || mode === "cpp-java" || mode === "cpp-python";
  if (!isCobol && !isCpp) {
    throw new Error("转换类型必须是 cobol-java 或 cpp；C++ 目标通过 --target java|python 选择。");
  }
  const state = await loadWorkspace(root);
  const snapshot = await readJsonArtifact<DiscoverySnapshot>(root, "discovery.json");
  await assertDiscoveryFresh(root, snapshot);
  await assertApprovalFresh(state, "migration-plan-review", "MODERNIZATION_BRIEF.md");
  await assertBusinessApprovalFresh(state, root);
  await assertAdvisorReviewDisposition(root, "business");
  await assertAdvisorReviewDisposition(root, "assessment");
  await assertAdvisorReviewDisposition(root, "plan");

  if (!sourceArguments.length) throw new Error("至少需要指定一个源文件。");
  if (isCobol && sourceArguments.length !== 1) throw new Error("当前 COBOL 试点一次只接受一个程序文件。");
  const sourceUnits: Array<{ path: string; source: string }> = [];
  const cppExtensions = [".cc", ".cpp", ".cxx", ".hpp", ".hh", ".hxx"];
  const cobolExtensions = [".cbl", ".cob", ".cobol", ".cpy"];
  for (const sourceArgument of sourceArguments) {
    const absoluteSource = resolve(root, sourceArgument);
    const sourcePath = relative(root, absoluteSource);
    if (isAbsolute(sourcePath) || sourcePath === ".." || sourcePath.startsWith(".." + sep)) {
      throw new Error("转换源文件必须位于仓库根目录内：" + sourceArgument);
    }
    const normalizedPath = sourcePath.split(sep).join("/");
    const scanned = snapshot.files.find((file) => file.path === normalizedPath);
    if (!scanned || !(isCobol ? cobolExtensions : cppExtensions).includes(scanned.extension)) {
      throw new Error(isCobol
        ? "转换源文件必须是已清点的 COBOL 程序或 Copybook 文件（.cbl/.cob/.cobol/.cpy）：" + normalizedPath
        : "转换源文件必须是已清点的 C++ 源码文件（.cc/.cpp/.cxx/.hpp/.hh/.hxx）：" + normalizedPath);
    }
    sourceUnits.push({ path: normalizedPath, source: await readFile(absoluteSource, "utf8") });
  }

  const normalizedPaths = sourceUnits.map((item) => item.path);
  const normalizedPath = normalizedPaths.join(", ");
  let targetLanguage: "java" | "python" = "java";
  let targetOptions: CppTargetOptions | undefined;
  if (isCobol) {
    if (targetOverride) throw new Error("当前 COBOL 数据记录试点固定生成 Java，不接受 --target。");
  } else {
    const configText = await readArtifact(root, "transformation.json");
    const config = configText
      ? parseJsonWithSchema(configText, TransformationConfigSchema, "transformation.json")
      : TransformationConfigSchema.parse({ schemaVersion: 1 });
    const modeTarget = mode === "cpp-java" ? "java" : mode === "cpp-python" ? "python" : undefined;
    targetLanguage = TransformationTargetSchema.parse(targetOverride ?? modeTarget ?? config.defaults.cpp);
    targetOptions = targetLanguage === "java" ? config.cpp.java : config.cpp.python;
  }

  const conversionId = isCobol ? "cobol-java" : "cpp-" + targetLanguage;
  const inputFingerprint = createHash("sha256").update(JSON.stringify({
    conversionId,
    targetLanguage,
    sources: sourceUnits.map((item) => ({
      path: item.path,
      sha256: createHash("sha256").update(item.source).digest("hex"),
    })),
  })).digest("hex");
  const sourceDigest = inputFingerprint.slice(0, 10);
  const artifactPrefix = "transformation/runs/" + conversionId + "-" + sourceDigest;
  const taskId = "transform-" + conversionId + "-" + sourceDigest;
  const at = new Date().toISOString();
  const targetTitle = targetLanguage === "java" ? "Java" : "Python";
  await registerTask(state, {
    id: taskId,
    title: (isCobol ? "COBOL 数据记录到 Java 转换：" : "C++ 数据类到 " + targetTitle + " 转换：") + normalizedPath,
    skill: "transformation-" + conversionId,
    mode: "deterministic",
    dependsOn: ["migration-plan-review"],
    enabled: true,
    status: "pending",
    checks: [
      { id: "source-ir-written", description: "语言无关或源语言 IR 已写入工作区", required: true, status: "pending", evidence: [] },
      { id: "transformation-spec-written", description: "转换规格已写入工作区", required: true, status: "pending", evidence: [] },
      { id: "target-files-written", description: "目标语言生成文件已写入隔离目录", required: true, status: "pending", evidence: [] },
      { id: "validation-report-written", description: "转换验证报告已写入工作区", required: true, status: "pending", evidence: [] },
      { id: "advisor-review-recorded", description: "该转换任务的独立 Advisor 多视角审查已记录", required: true, status: "pending", evidence: [] },
      { id: "advisor-disposition-approved", description: "该转换任务的 Advisor findings 已由人工处置；无待处置项时自动完成", required: false, status: "pending", evidence: [] },
    ],
    updatedAt: at,
    notes: [isCobol
      ? "当前仅生成 COBOL 平面数据记录模型；业务过程和行为等价验证尚未实现。"
      : "当前仅转换受限 C++ class/struct 数据成员；方法、控制流、ABI 和业务行为等价验证尚未实现。"],
  });
  await startTask(state, taskId);

  try {
    let clangSemantics: CppClangAnalysisReport | undefined;
    if (isCpp) {
      let compilationDatabase = clangOptions.compilationDatabase;
      if (!compilationDatabase) {
        try {
          await readFile(resolve(root, "compile_commands.json"), "utf8");
          compilationDatabase = "compile_commands.json";
        } catch (error) {
          if (!(error && typeof error === "object" && "code" in error && error.code === "ENOENT")) throw error;
        }
      }
      const translationUnits = sourceUnits
        .filter((item) => [".cc", ".cpp", ".cxx"].includes(item.path.slice(item.path.lastIndexOf(".")).toLowerCase()))
        .map((item) => item.path);
      if (compilationDatabase && translationUnits.length) {
        clangSemantics = await analyzeCppWithClang(root, translationUnits, {
          compilationDatabasePath: compilationDatabase,
          ...(clangOptions.clang ? { clangExecutable: clangOptions.clang } : {}),
          ...(clangOptions.commandIndex !== undefined ? { commandIndex: clangOptions.commandIndex } : {}),
        });
        await writeWorkspaceFile(root, "evidence/ast/cpp-clang-semantic.json",
          JSON.stringify(clangSemantics, null, 2) + "\n");
        if (clangSemantics.status !== "passed") {
          throw new Error("Clang 语义分析失败，已阻断 C++ 代码生成；请检查 .legacy-modernization/evidence/ast/cpp-clang-semantic.json。");
        }
      } else if (clangOptions.compilationDatabase) {
        throw new Error("指定了编译数据库，但转换输入中没有可用于编译数据库匹配的 .cc/.cpp/.cxx 翻译单元。");
      }
    }

    const generated = isCobol
      ? generateCobolJavaRecord(sourceUnits[0]!.source, normalizedPath)
      : await generateCppProject(sourceUnits, targetLanguage, targetOptions!);
    for (const file of generated.changes.files) {
      const existing = await readWorkspaceFile(root, file.path);
      if (existing !== undefined && existing !== file.content) {
        throw new Error("目标工作区已有不同内容，拒绝覆盖生成文件：" + file.path);
      }
    }

    const sourceIrPath = ".legacy-modernization/" + artifactPrefix + "/source-ir.json";
    const specPath = ".legacy-modernization/" + artifactPrefix + "/spec.json";
    const changeSetPath = ".legacy-modernization/" + artifactPrefix + "/code-change-set.json";
    const validationPath = ".legacy-modernization/" + artifactPrefix + "/validation-report.json";
    // 同一文本同时用于落盘与 Advisor 输入，避免二次序列化导致输入指纹失配。
    const sourceIrText = JSON.stringify(generated.programIR, null, 2) + "\n";
    const specText = JSON.stringify(generated.spec, null, 2) + "\n";
    await writeWorkspaceFile(root, artifactPrefix + "/source-ir.json", sourceIrText);
    await markCheckDone(state, taskId, "source-ir-written", [sourceIrPath]);
    await writeWorkspaceFile(root, artifactPrefix + "/spec.json", specText);
    await markCheckDone(state, taskId, "transformation-spec-written", [specPath]);
    for (const file of generated.changes.files) {
      const existing = await readWorkspaceFile(root, file.path);
      if (existing === undefined) await writeWorkspaceFile(root, file.path, file.content);
    }
    await markCheckDone(state, taskId, "target-files-written",
      generated.changes.files.map((file) => ".legacy-modernization/" + file.path));
    const baseValidation = await validateGeneratedCode(generated.changes, generated.validation);
    const validation = isCpp ? ValidationReportSchema.parse({
      ...baseValidation,
      checks: [...baseValidation.checks, {
        name: "Clang 编译数据库语义分析",
        status: clangSemantics ? "passed" : "not-run",
        detail: clangSemantics
          ? "已用 Clang 解析 " + clangSemantics.files.length + " 个真实翻译单元；检测到的高级语义仍需目标适配器支持和独立验证。"
          : "未提供匹配的 compile_commands.json；本次仅使用受限 Tree-sitter 前端，不具备编译器级语义证据。",
      }],
    }) : baseValidation;
    const changeSetText = JSON.stringify(generated.changes, null, 2) + "\n";
    const validationText = JSON.stringify(validation, null, 2) + "\n";
    await writeWorkspaceFile(root, artifactPrefix + "/code-change-set.json", changeSetText);
    await writeWorkspaceFile(root, artifactPrefix + "/validation-report.json", validationText);
    await markCheckDone(state, taskId, "validation-report-written", [changeSetPath, validationPath]);

    const advisorInputs: AdvisorReviewInput[] = [
      ...sourceUnits.map((item) => ({ path: item.path, content: item.source })),
      { path: sourceIrPath, content: sourceIrText },
      { path: specPath, content: specText },
      { path: changeSetPath, content: changeSetText },
      { path: validationPath, content: validationText },
    ];
    const advisorInputSnapshot = {
      schemaVersion: 1,
      taskId,
      createdAt: new Date().toISOString(),
      sourceDigests: Object.fromEntries(advisorInputs.map((item) => [
        item.path, createHash("sha256").update(item.content).digest("hex"),
      ])),
    };
    await writeWorkspaceFile(
      root, artifactPrefix + "/advisor-review-inputs.json",
      JSON.stringify(advisorInputSnapshot, null, 2) + "\n",
    );
    const advisor = await runAdvisorMultiEyesReview(
      root, state.context.workspaceId, "transform",
      process.env.ADVISOR_WORKER_MODEL?.trim() || "deterministic-transformer", advisorInputs, taskId,
    );
    const advisorPath = ".legacy-modernization/advisor-reviews/transform/" + taskId + "/review.json";
    await markCheckDone(state, taskId, "advisor-review-recorded", [advisorPath, advisor.reviewId]);
    if (!advisor.decisionRequired) {
      await markCheckDone(state, taskId, "advisor-disposition-approved", [advisorPath, "decisionRequired=false"]);
    }
    console.log("Advisor multiple-eyes review: " + advisor.status +
      (advisor.decisionRequired
        ? "；需要执行 npm run dev -- approve advisor transform " + root + " " + taskId + " --actor <审阅人> --comment <处置理由>。"
        : "。"));
    await completeTask(state, taskId, {
      status: validation.status === "blocked" ? "blocked" : "partial",
      note: validation.status === "blocked"
        ? "目标语言编译或语法检查失败；请检查 validation-report.json 后修正生成模型。"
        : isCobol
          ? "数据记录产物已生成；目标语言编译/语法检查已记录，但业务行为等价验证尚未执行。"
          : "C++ 数据类产物已生成；目标语言编译/语法检查已记录，但业务行为等价验证尚未执行。",
    });
  } catch (error) {
    await resetInProgressTasks(state, "代码生成、Clang 或 Advisor 审查失败；请检查工作区并重新执行。");
    throw error;
  }
}

async function runCppSemantic(
  root: string,
  sourcePaths: string[],
  options: { compilationDatabase?: string; clang?: string; commandIndex?: number },
): Promise<void> {
  if (!sourcePaths.length) {
    throw new Error("用法：npm run dev -- cpp-semantic <仓库路径> <翻译单元.cpp...> [--compilation-database 路径]");
  }
  for (const path of sourcePaths) {
    if (![".cc", ".cpp", ".cxx"].includes(path.slice(path.lastIndexOf(".")).toLowerCase())) {
      throw new Error("Clang 语义分析输入必须是编译数据库中的 C++ 翻译单元：" + path);
    }
  }
  const report = await analyzeCppWithClang(root, sourcePaths, {
    compilationDatabasePath: options.compilationDatabase ?? "compile_commands.json",
    ...(options.clang ? { clangExecutable: options.clang } : {}),
    ...(options.commandIndex !== undefined ? { commandIndex: options.commandIndex } : {}),
  });
  const artifact = "evidence/ast/cpp-clang-semantic.json";
  await writeWorkspaceFile(root, artifact, JSON.stringify(report, null, 2) + "\n");
  console.log("Clang 语义分析：" + report.status);
  console.log("翻译单元：" + report.files.length);
  console.log("产物：" + resolve(root, ".legacy-modernization", artifact));
  for (const file of report.files) {
    const unsupported = file.unsupportedFeatures.length
      ? "；高级语义：" + file.unsupportedFeatures.join("、")
      : "";
    console.log(file.sourcePath + "：" + file.status + unsupported);
    if (file.diagnostics) console.log(file.diagnostics);
  }
  if (report.status !== "passed") {
    throw new Error("Clang 解析失败；报告已保存，不能将该翻译单元标记为语义分析完成。");
  }
}

async function printStatus(root: string): Promise<void> {
  const state = await loadWorkspace(root);
  console.log("工作区：" + resolve(root, ".legacy-modernization"));
  console.log("当前阶段：" + state.context.currentStage);
  console.log("状态：" + state.context.status);
  for (const task of state.tasks.tasks) {
    const marker = task.status === "done" ? "[x]" : task.status === "in_progress" || task.status === "partial"
      ? "[~]" : task.status === "blocked" ? "[-]" : "[ ]";
    console.log(marker + " " + task.id + " — " + task.title + "（" + task.status + "）");
    for (const check of task.checks) console.log("    " + (check.status === "done" ? "[x] " : "[ ] ") +
      check.id + (check.evidence.length ? " — " + check.evidence.join("、") : ""));
  }
}
async function executeCommand(command: string, parsed: ParsedArgs): Promise<void> {
  if (command === "help" || command === "--help" || command === "-h" || parsed.positionals.includes("--help")) {
    printHelp(); return;
  }
  if (!["init", "migrate", "discover", "shard", "semantic", "cpp-semantic", "business", "baseline", "coverage", "graph", "assess", "approve", "plan", "transform", "status", "decision", "review", "exception"].includes(command)) throw new Error("未知命令：" + command);
  if (Number(process.versions.node.split(".")[0]) < 26) {
    console.warn("警告：当前 Node.js " + process.version + " 低于最低要求 >=26.0.0，建议升级后再运行。");
  }
  if (command === "coverage") {
    const root = resolve(parsed.positionals[0] ?? process.cwd());
    const ledger = await readJsonArtifact<CoverageLedger>(root, "coverage-ledger.json");
    console.log(JSON.stringify({
      inventory: ledger.inventory,
      ast: {
        candidateFiles: ledger.ast.candidateFiles,
        analyzedFiles: ledger.ast.analyzedFiles,
        parsedFiles: ledger.ast.parsedFiles,
        syntaxErrorFiles: ledger.ast.syntaxErrorFiles,
        parserErrorFiles: ledger.ast.parserErrorFiles,
        notAnalyzedFiles: ledger.ast.notAnalyzedFiles,
        notAstSourceFiles: ledger.ast.notAstSourceFiles,
        unparsedSourceFiles: ledger.ast.unparsedSourceFiles,
        byLanguage: ledger.ast.byLanguage,
        ...(parsed.includeFiles ? { fileStatuses: ledger.ast.fileStatuses } : {}),
      },
      entityGraph: ledger.entityGraph,
      semanticGraph: ledger.semanticGraph,
      gaps: ledger.gaps,
    }, null, 2));
    return;
  }
  if (command === "graph") {
    const [action, rootArgument, nodeId, targetId] = parsed.positionals;
    const root = resolve(rootArgument ?? process.cwd());
    if (!action || !nodeId || !["neighbors", "impact", "path"].includes(action)) {
      throw new Error("用法：npm run dev -- graph neighbors|impact <仓库> <节点 ID> [--direction incoming|outgoing|both] [--max-depth N]；graph path <仓库> <起点 ID> <终点 ID>");
    }
    const graph = await readJsonArtifact<CodeEvidenceGraph>(root, "code-evidence-graph.json");
    if (action === "path") {
      if (!targetId) throw new Error("graph path 缺少终点节点 ID。");
      console.log(JSON.stringify(findCodeEvidencePathsDetailed(graph, {
        fromNodeId: nodeId, toNodeId: targetId, direction: parsed.direction ?? "outgoing",
        maxDepth: parsed.maxDepth ?? 4,
      }), null, 2));
    } else {
      const query = { nodeId, direction: parsed.direction ?? (action === "impact" ? "incoming" as const : "both" as const),
        maxDepth: parsed.maxDepth ?? 1 };
      const result = action === "impact" ? getCodeEvidenceImpact(graph, nodeId, query) : queryCodeEvidenceGraph(graph, query);
      console.log(JSON.stringify(result, null, 2));
    }
    return;
  }
  if (command === "approve") {
    const target = parsed.positionals[0];
    if (!target) throw new Error("用法：npm run dev -- approve preflight|business|assessment|plan <仓库路径>");
    if (target === "advisor") {
      const stage = parsed.positionals[1];
      const root = resolve(parsed.positionals[2] ?? process.cwd());
      if (!stage || !["business", "assessment", "plan", "transform"].includes(stage)) {
        throw new Error("用法：approve advisor business|assessment|plan <仓库路径>；Transform：approve advisor transform <仓库路径> <任务 ID>。必须提供 --actor 和 --comment。");
      }
      const transformTaskId = stage === "transform" ? parsed.positionals[3] : undefined;
      if (stage === "transform" && !transformTaskId) throw new Error("approve advisor transform 必须提供转换任务 ID。");
      await recordAdvisorReviewDisposition(root, stage as AdvisorReviewStage,
        parsed.actor ?? "", parsed.comment ?? "", transformTaskId);
      await assertAdvisorReviewDisposition(root, stage as AdvisorReviewStage, transformTaskId);
      if (stage === "transform" && transformTaskId) {
        const state = await loadWorkspace(root);
        const task = state.tasks.tasks.find((item) => item.id === transformTaskId);
        if (!task) throw new Error("工作区中不存在转换任务：" + transformTaskId);
        if (task.checks.some((check) => check.id === "advisor-disposition-approved")) {
          const completionStatus = task.status === "blocked" ? "blocked" : "partial";
          const approvalPath = ".legacy-modernization/advisor-reviews/transform/" + transformTaskId + "/approval.json";
          await markCheckDone(state, transformTaskId, "advisor-disposition-approved", [approvalPath]);
          await completeTask(await loadWorkspace(root), transformTaskId, {
            status: completionStatus, note: "Transform Advisor 人工处置已记录；行为等价仍需独立验证。",
          });
        }
      }
      console.log("已记录 Advisor review 人工处置：" + stage +
        (transformTaskId ? " / " + transformTaskId : "") + "。");
      return;
    }
    const root = resolve(parsed.positionals[1] ?? process.cwd());
    await recordApproval(root, target, { actor: parsed.actor, comment: parsed.comment }); return;
  }
  if (command === "exception") {
    const [action, rootArgument, idOrClaim] = parsed.positionals;
    const root = resolve(rootArgument ?? process.cwd());
    if (action === "list") {
      const content = await readArtifact(root, "PRESERVATION_EXCEPTIONS.json");
      console.log(content ?? "当前尚无保真例外登记；请先执行 business。");
      return;
    }
    if (!idOrClaim) throw new Error("exception 命令缺少 Claim-ID 或 Exception-ID。");
    if (action === "propose") {
      if (!parsed.exceptionPhase || !parsed.exceptionChangeKind ||
          !parsed.currentBehavior || !parsed.proposedBehavior || !parsed.evidence) {
        throw new Error("propose 必须提供 --phase、--change-kind、--baseline、--proposed、--evidence、--actor 和 --comment。");
      }
      const entry = await proposePreservationException(root, {
        claimId: idOrClaim,
        phase: parsed.exceptionPhase as PreservationExceptionPhase,
        changeKind: parsed.exceptionChangeKind as PreservationExceptionChangeKind,
        currentBehavior: parsed.currentBehavior,
        proposedBehavior: parsed.proposedBehavior,
        rationale: parsed.comment ?? "",
        evidencePaths: parsed.evidence.split(",").map((item) => item.trim()).filter(Boolean),
        riskIds: (parsed.riskIds ?? "").split(",").map((item) => item.trim()).filter(Boolean),
        uncertaintyIds: (parsed.uncertaintyIds ?? "").split(",").map((item) => item.trim()).filter(Boolean),
        actor: parsed.actor ?? "",
      });
      console.log("已登记保真例外：" + entry.id + "；状态 proposed。请先 review advisor business，再记录 Advisor 处置，最后执行 exception approve。");
      return;
    }
    if (action === "approve" || action === "reject") {
      await assertAdvisorReviewDisposition(root, "business");
      const registerRaw = await readArtifact(root, "PRESERVATION_EXCEPTIONS.json");
      if (!registerRaw) throw new Error("保真例外登记不存在；请先执行 business。");
      const register = JSON.parse(registerRaw) as { entries?: Array<{ id?: string; phase?: string }> };
      const exception = register.entries?.find((entry) => entry.id === idOrClaim);
      if (!exception) throw new Error("不存在保真例外：" + idOrClaim);
      if (exception.phase === "phase-b") await assertAdvisorReviewDisposition(root, "plan");
      if (action === "approve") {
        await approvePreservationException(root, idOrClaim, parsed.actor ?? "", parsed.comment ?? "");
      } else {
        await rejectPreservationException(root, idOrClaim, parsed.actor ?? "", parsed.comment ?? "");
      }
      console.log("保真例外 " + idOrClaim + " 已" + (action === "approve" ? "批准" : "拒绝") +
        "。登记变化使 Advisor 输入摘要和业务审批失效；请重新执行 review advisor business" +
        (exception.phase === "phase-b" ? "、review advisor plan" : "") +
        "，然后重新执行必要的人工处置和 approve business。");
      return;
    }
    throw new Error("exception action 必须是 propose、approve、reject 或 list。");
  }
  if (command === "review") {
    if (parsed.positionals[0] !== "advisor") throw new Error("用法：npm run dev -- review advisor business|assessment|plan|transform <仓库路径> [转换任务 ID]");
    const stage = parsed.positionals[1];
    const root = resolve(parsed.positionals[2] ?? process.cwd());
    if (stage !== "business" && stage !== "assessment" && stage !== "plan" && stage !== "transform") {
      throw new Error("Advisor review 阶段必须是 business、assessment、plan 或 transform。");
    }
    await rerunAdvisorReview(root, stage, parsed.positionals[3]);
    return;
  }
  if (command === "baseline") {
    const [action, rootArgument, phaseValue, runPath] = parsed.positionals;
    const root = resolve(rootArgument ?? process.cwd());
    if ((phaseValue !== "phase-a" && phaseValue !== "phase-b") || !runPath) {
      throw new Error("用法：npm run dev -- baseline import|compare <仓库路径> phase-a|phase-b <脱敏运行记录.json>");
    }
    if (action === "import") {
      const run = await importBehaviorRun(root, phaseValue, runPath);
      console.log("行为基线已导入：" + run.runId + " / " + phaseValue + " / " + run.cases.length + " cases");
      return;
    }
    if (action === "compare") {
      if (!(await readArtifact(root, "BUSINESS_TRACEABILITY.json")) ||
          !(await readArtifact(root, "BUSINESS_ARTIFACTS.json"))) {
        throw new Error("行为比较必须在 business artifacts 已生成后执行，以便将差异自动登记到风险和不确定性清单。");
      }
      const comparison = await compareBehaviorRun(root, phaseValue, runPath);
      const audit = await refreshBehaviorAuditRegisters(root);
      console.log("行为比较：" + phaseValue);
      console.log(JSON.stringify(comparison.summary, null, 2));
      console.log("风险登记：" + audit.risks + " 项；不确定性登记：" + audit.uncertainties + " 项。");
      console.log("完整报告：.legacy-modernization/" +
        (phaseValue === "phase-a" ? "BEHAVIOR_COMPARISON_PHASE_A.json" : "BEHAVIOR_COMPARISON_PHASE_B.json"));
      if (comparison.summary.changed || comparison.summary.missing || comparison.summary.unknown) {
        console.log("存在行为差异、缺失或未知项；不得据此自动批准行为等价。");
      }
      return;
    }
    throw new Error("baseline action 必须是 import 或 compare。");
  }
  if (command === "decision") {
    const [kind, idOrStatus, statusOrRoot, rootArgument] = parsed.positionals;
    const validStatus = (value: string | undefined): value is "open" | "investigating" | "accepted" | "mitigating" | "resolved" =>
      value === "open" || value === "investigating" || value === "accepted" ||
      value === "mitigating" || value === "resolved";
    if (kind === "risk-batch" || kind === "uncertainty-batch") {
      const batchStatus = idOrStatus;
      const batchRoot = statusOrRoot;
      const ids = (kind === "risk-batch" ? parsed.riskIds : parsed.uncertaintyIds)
        ?.split(",").map((item) => item.trim()).filter(Boolean) ?? [];
      if (!validStatus(batchStatus) || !batchRoot || !ids.length) {
        throw new Error("用法：npm run dev -- decision risk-batch|uncertainty-batch <状态> <仓库路径> --risk-ids|--uncertainty-ids <ID1,ID2,...> --actor <审阅人> --comment <统一处置理由>");
      }
      await recordAuditDecisions(resolve(batchRoot), kind === "risk-batch" ? "risk" : "uncertainty",
        ids, batchStatus, parsed.actor ?? "", parsed.comment ?? "");
      console.log("审计登记批量处置完成：" + ids.length + " 项 -> " + batchStatus + "；每项均已单独写入 history 和 AUDIT_TRAIL.jsonl。");
      return;
    }
    const id = idOrStatus;
    const status = statusOrRoot;
    if ((kind !== "risk" && kind !== "uncertainty") || !id || !validStatus(status) || !rootArgument) {
      throw new Error("用法：npm run dev -- decision risk|uncertainty <ID> open|investigating|accepted|mitigating|resolved <仓库路径> --actor <审阅人> --comment <处置理由>");
    }
    await recordAuditDecision(resolve(rootArgument), kind, id, status,
      parsed.actor ?? "", parsed.comment ?? "");
    console.log("审计登记已更新：" + kind + "/" + id + " -> " + status);
    return;
  }
  if (command === "cpp-semantic") {
    const root = resolve(parsed.positionals[0] ?? process.cwd());
    await runCppSemantic(root, parsed.positionals.slice(1), {
      ...(parsed.compilationDatabase ? { compilationDatabase: parsed.compilationDatabase } : {}),
      ...(parsed.clang ? { clang: parsed.clang } : {}),
      ...(parsed.commandIndex !== undefined ? { commandIndex: parsed.commandIndex } : {}),
    });
    return;
  }
  if (command === "transform") {
    const mode = parsed.positionals[0];
    const root = resolve(parsed.positionals[1] ?? process.cwd());
    const sourcePath = parsed.positionals[2];
    const sourcePaths = parsed.positionals.slice(2);
    if (!mode || !sourcePaths.length) throw new Error("用法：npm run dev -- transform cobol-java|cpp <仓库路径> <源文件路径...> [--target java|python]");
    await runTransform(root, mode, sourcePaths, parsed.target, {
      ...(parsed.compilationDatabase ? { compilationDatabase: parsed.compilationDatabase } : {}),
      ...(parsed.clang ? { clang: parsed.clang } : {}),
      ...(parsed.commandIndex !== undefined ? { commandIndex: parsed.commandIndex } : {}),
    });
    return;
  }
  const root = resolve(parsed.positionals[0] ?? process.cwd());
  if (command === "migrate") {
    const workflow = await loadWorkflowSkill(APP_ROOT);
    const state = await migrateWorkspace(root, workflow);
    console.log("工作区已升级到工作流 " + workflow.version + "。");
    console.log("旧评估和迁移计划审批已失效；请重新执行 business、approve business、assess。");
    console.log("业务 artifacts：.legacy-modernization/BUSINESS_CONTEXT.md 等五项文件。");
    return;
  }
  if (command === "init") {
    const workflow = await loadWorkflowSkill(APP_ROOT);
    const logger = new RunLogger(root, { command: "init", workflowVersion: workflow.version });
    try {
      await logger.emit("run.started", { command: "init", workflowVersion: workflow.version });
      const bootstrapSkill = await loadCapabilitySkill(APP_ROOT, "workspace-bootstrap");
      const state = await initializeWorkspace(root, workflow);
      await logger.emit("workspace.initialized", {
        workspaceId: state.context.workspaceId, workflow: workflow.name,
        workflowVersion: workflow.version, taskCount: state.tasks.tasks.length,
      });
      await logger.emit("run.completed", { logPath: ".legacy-modernization/" + logger.path });
      console.log("工作区已初始化：" + resolve(root, ".legacy-modernization"));
      console.log("工作流：" + workflow.name + "；初始化能力：" + bootstrapSkill.name);
      console.log("任务数：" + state.tasks.tasks.length);
      console.log("运行日志：" + resolve(root, ".legacy-modernization", logger.path));
    } catch (error) {
      await logger.emit("run.failed", { error: describeError(error) }, "error").catch(() => undefined);
      throw error;
    } finally { await logger.flush(); }
  } else if (command === "discover") await runDiscovery(root);
  else if (command === "shard") await runShardedDiscovery(root, parsed);
  else if (command === "semantic") await runSemantic(root);
  else if (command === "business") await runBusinessReverseEngineering(root, parsed.provider, parsed.model, parsed.timeoutMs);
  else if (command === "assess") await runAssessment(root, parsed.provider, parsed.model, parsed.timeoutMs);
  else if (command === "plan") await runPlan(root, parsed.provider, parsed.model, parsed.timeoutMs);
  else await printStatus(root);
}
async function main(): Promise<void> {
  const command = process.argv[2] ?? "help";
  const parsed = parseArgs(process.argv.slice(3));
  if (command === "help" || command === "--help" || command === "-h" ||
      parsed.positionals.includes("--help") || command === "status") {
    await executeCommand(command, parsed);
    return;
  }
  const allowed = ["init", "migrate", "discover", "shard", "semantic", "cpp-semantic",
    "business", "baseline", "assess", "approve", "plan", "transform", "decision", "review", "exception"];
  if (!allowed.includes(command)) {
    await executeCommand(command, parsed);
    return;
  }
  const rootArgument = command === "approve"
    ? (parsed.positionals[0] === "advisor" ? parsed.positionals[2] : parsed.positionals[1])
    : command === "transform" ? parsed.positionals[1]
    : command === "cpp-semantic" ? parsed.positionals[0]
    : command === "decision" ? (parsed.positionals[0] === "risk-batch" || parsed.positionals[0] === "uncertainty-batch" ? parsed.positionals[2] : parsed.positionals[3])
    : command === "review" ? parsed.positionals[2]
    : command === "exception" ? parsed.positionals[1]
    : command === "baseline" || command === "graph" ? parsed.positionals[1]
    : parsed.positionals[0];
  const root = resolve(rootArgument ?? process.cwd());
  await withWorkspaceRunLock(root, () => executeCommand(command, parsed), { waitMs: 30_000 });
}
main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
  // 第三方模型 SDK 在失败路径可能残留子进程句柄，显式退出避免命令挂起。
  process.exit(1);
});
