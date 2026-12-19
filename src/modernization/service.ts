import type { AgentProvider, TextGenerationRequest } from "../agents/types.js";
import type { AppConfig } from "../config.js";
import {
  collectContextFiles,
  type DiscoverySnapshot,
} from "../discovery/scanner.js";

const ASSESSMENT_SYSTEM_PROMPT = [
  "你是一名企业级遗留系统现代化架构师。",
  "只依据输入的仓库发现快照和文件摘录作判断；不得编造不存在的模块、调用关系、业务规则或测试结果。",
  "所有关于仓库的事实都必须附带精确的相对文件路径作为证据。",
  "把事实、推断、假设和未知项分开；没有证据的业务语义必须标记为需要系统 owner 确认。",
  "不要建议直接整体重写。优先提出小范围、可回滚、可验证的试点。",
  "不要声称执行过构建、测试、静态分析或运行验证；这些命令尚未由本工具执行。",
].join("\n");

const PLAN_SYSTEM_PROMPT = [
  "你是一名负责企业遗留系统迁移的 Staff / Principal Engineer。",
  "根据评估报告设计分阶段、依赖顺序明确、可审查的迁移计划。",
  "每项工作都必须给出范围、前置条件、验收标准、回滚策略、风险和需要的人工批准。",
  "把可机械化的变更与需要语义判断的变更分开；优先确定性 codemod 和小批次 pilot。",
  "明确旧系统 baseline、行为等价 Judge、独立 Reviewer 和验证证据的建设顺序。",
  "不允许 Agent 自行扩大修改范围、改变业务规则、访问生产系统或自动部署。",
].join("\n");

function compactDiscovery(snapshot: DiscoverySnapshot): Record<string, unknown> {
  return {
    root: snapshot.root,
    capturedAt: snapshot.capturedAt,
    totalFiles: snapshot.totalFiles,
    truncated: snapshot.truncated,
    languageCounts: snapshot.languageCounts,
    buildSystems: snapshot.buildSystems,
    manifests: snapshot.manifests,
    entryPoints: snapshot.entryPoints,
    samplePaths: snapshot.files.slice(0, 300).map((file) => ({
      path: file.path,
      language: file.language,
      sizeBytes: file.sizeBytes,
    })),
  };
}

function buildRequest(
  prompt: string,
  systemPrompt: string,
  config: AppConfig,
  cwd: string,
): TextGenerationRequest {
  return {
    prompt,
    systemPrompt,
    model: config.model,
    cwd,
    timeoutMs: config.timeoutMs,
  };
}

export async function createAssessment(
  rootPath: string,
  snapshot: DiscoverySnapshot,
  provider: AgentProvider,
  config: AppConfig,
): Promise<string> {
  const contextFiles = await collectContextFiles(rootPath, snapshot);
  const prompt = [
    "请对该仓库进行第一轮遗留应用现代化评估。",
    "不要把扫描器未执行的 AST / call graph / data-flow 分析当作已完成。",
    "## 静态发现快照",
    JSON.stringify(compactDiscovery(snapshot), null, 2),
    "## 有限文件证据",
    ...contextFiles.map((file) =>
      "### " + file.path + (file.truncated ? " (excerpt truncated)" : "") + "\n" + file.content,
    ),
    "## 输出结构",
    "1. Executive Summary（附证据范围和置信度）",
    "2. 当前技术栈与构建入口（逐条给出路径证据）",
    "3. 架构 / 依赖方面已观察到的事实与尚未确认的推断",
    "4. Modernization Drivers 与候选路线（区分升级、框架迁移、依赖治理、重构、架构 / 数据迁移）",
    "5. 风险与未知项（业务规则、数据语义、接口兼容、测试、部署、安全）",
    "6. Readiness Gaps：基线、测试、依赖图、接口契约、业务 owner、运行时证据",
    "7. 推荐的 pilot：范围、目标、成功指标、退出条件",
    "8. 下一步需要系统 owner 回答的问题",
    "凡是无法从证据确认的内容，请明确写“待确认”，不要猜测。",
  ].join("\n\n");

  const result = await provider.generateText(buildRequest(prompt, ASSESSMENT_SYSTEM_PROMPT, config, rootPath));
  return result.text;
}

export async function createMigrationPlan(
  rootPath: string,
  snapshot: DiscoverySnapshot,
  assessment: string,
  provider: AgentProvider,
  config: AppConfig,
): Promise<string> {
  const prompt = [
    "基于下面的仓库快照与已审阅的现代化评估，生成 Migration Plan。",
    "## 仓库快照",
    JSON.stringify(compactDiscovery(snapshot), null, 2),
    "## Assessment",
    assessment,
    "## Plan 输出要求",
    "1. Scope / Non-goals：明确本次 pilot 做什么、不做什么。",
    "2. Readiness Gate：baseline、owner、目标版本、行为等价规则和数据样本。",
    "3. Rulebook：迁移规则、例外、证据和版本控制策略。",
    "4. Dependency Map：列出真实依赖；未知依赖明确标记待分析。",
    "5. Work Packages：按编号列任务，每项包含范围、依赖、风险、执行角色、验收和回滚。",
    "6. Validation Matrix：构建、单测、契约、集成、E2E、安全、性能和 parity judge。",
    "7. Pilot / Rollout：批次大小、审查点、canary / rollback 条件。",
    "8. Human Approval：列出不得由 Agent 自行批准的决定。",
    "9. Exit Criteria：可测量的完成标准和剩余风险。",
    "对每个涉及现有代码的任务，给出文件路径范围；没有静态证据时不要虚构路径。",
    "计划是提案，不是已批准的执行指令。本工具不会修改被扫描仓库的源文件。",
  ].join("\n\n");

  const result = await provider.generateText(buildRequest(prompt, PLAN_SYSTEM_PROMPT, config, rootPath));
  return result.text;
}
