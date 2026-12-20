import { randomUUID } from "node:crypto";
import { resolve, basename } from "node:path";
import { initializeArtifactLayout, readArtifact, writeArtifact, removeArtifact } from "../storage/artifacts.js";
import type { AgentSkill } from "../skills/loader.js";
import type { TaskCheck, TasksDocument, WorkspaceContext, WorkspaceTask, WorkflowStepDefinition } from "./types.js";
import { parseJsonWithSchema, TasksDocumentSchema, WorkspaceContextSchema } from "../contracts/index.js";

const ARTIFACTS = {
  context: "context.json",
  tasks: "tasks.json",
  intent: "INTENT.md",
  preflight: "PREFLIGHT.md",
  baseline: "BASELINE.md",
  entities: "entities.json",
  ast: "ast.json",
  discovery: "discovery.json",
  assessment: "ASSESSMENT.md",
  migrationPlan: "MODERNIZATION_BRIEF.md",
  topology: "TOPOLOGY.json",
  topologyHtml: "TOPOLOGY.html",
  businessRules: "BUSINESS_RULES.md",
  dataObjects: "DATA_OBJECTS.md",
  ruleReviews: "RULE_REVIEWS.json",
  modernizationBrief: "MODERNIZATION_BRIEF.md",
  deltaCatalog: "DELTA_CATALOG.md",
  playbook: "PLAYBOOK.md",
  verification: "VERIFICATION.md",
  verificationJson: "VERIFICATION.json",
  securityFindings: "SECURITY_FINDINGS.md",
  report: "REPORT.html",
  evidenceManifest: "EVIDENCE_MANIFEST.json",
  agentRouting: "agent-routing.json",
} as const;

export interface WorkspaceState { context: WorkspaceContext; tasks: TasksDocument; }
interface InitialEntityGraph {
  schemaVersion: 1; generatedAt: string; generator: "deterministic-ast-entity-graph";
  entities: unknown[]; relations: unknown[]; aliasIndex: Record<string, string[]>;
  stats: { entities: number; relations: number; files: number; symbols: number; unresolvedImports: number };
}

const INTENT_TEMPLATE = `# 项目意图

**系统名称：** UNANSWERED
**业务问题：** UNANSWERED
**期望结果：** UNANSWERED
**首选现代化路径：** 尚未决定（同栈升级 / 模块改造 / 重新设计 / 迁移部署 / 替换 / 进一步调查）
**目标技术栈或平台：** UNANSWERED
**约束：** UNANSWERED
**明确不做的事项：** UNANSWERED
**业务负责人 / 技术负责人：** UNANSWERED

本文件只记录人工确认的目标，不从仓库内容推断。请在批准预检前填写。
`;

const PREFLIGHT_TEMPLATE = `# 现代化预检

请与系统负责人共同填写全部字段。将每个 UNANSWERED 替换为明确答案，或填写“不适用 — 原因”。命令行会阻止仍含 UNANSWERED 的预检表通过审批。

## 源码与范围

- **源仓库 / 路径：** UNANSWERED
- **固定源码版本（commit / tag）：** UNANSWERED
- **分析整个系统还是局部切片（whole / slice）：** UNANSWERED
- **纳入的路径 / 模块：** UNANSWERED
- **排除的路径 / 模块：** UNANSWERED
- **代码行数、源码文件数及统计方法：** UNANSWERED
- **仓库 / 子模块数量及顶层模块边界：** UNANSWERED
- **生成代码、供应商代码和第三方代码的分类与排除策略：** UNANSWERED
- **数据库结构、存储过程、Copybook / 记录布局、文件、队列和批处理作业：** UNANSWERED
- **现有架构图、模块负责人和业务负责人：** UNANSWERED
- **分析期间是否允许修改源码（必须为否）：** 否 — 只读
- **受保护路径、敏感数据和禁止操作：** UNANSWERED

## 环境与工具链

- **当前环境能否构建这一固定版本（是 / 否 / 未知）：** UNANSWERED
- **当前环境能否运行相关测试（是 / 否 / 未知）：** UNANSWERED
- **所需运行时、编译器、包管理器及版本：** UNANSWERED
- **自定义构建 / 测试脚本或基础设施：** UNANSWERED
- **网络、凭据、外部服务或硬件依赖：** UNANSWERED
- **是否有编译器 / LSP 索引、静态分析、脱敏运行轨迹、作业历史和数据血缘证据：** UNANSWERED
- **是否已经运行过构建 / 安装 / 测试命令；如有，列出命令和证据：** UNANSWERED

## 历史与负责人

- **以前的现代化 / 迁移尝试及结果：** UNANSWERED
- **已知事故、关键边界条件和行为陷阱：** UNANSWERED
- **关键业务旅程、交易 / 作业族、服务等级和维护窗口：** UNANSWERED
- **业务负责人和技术联系人（填写角色 / 团队即可）：** UNANSWERED
- **审批限制和决策人：** UNANSWERED

## 人工决策

- **批准的分析边界：** UNANSWERED
- **允许的分析行为：** 只读清点、静态解析和证据提取；除非此处明确扩大范围。
- **禁止的行为：** 修改源码、安装依赖、运行构建 / 测试、部署和访问生产环境；除非另有审批。
- **审阅结论 / 备注：** UNANSWERED
- **审阅人角色和批准日期：** UNANSWERED

填写本表不代表授权执行构建、安装、测试、迁移或部署。每项操作都必须另行批准具体命令、工作副本、环境和副作用。
`;

const BASELINE_TEMPLATE = `# 遗留系统基线

**状态：** 尚未采集
**源码版本：** UNANSWERED
**环境 / 工具链指纹：** UNANSWERED

初始化工作区不会执行构建或测试。只有在计划明确批准具体命令、工作副本、环境及副作用后，才能采集可复现基线。原始日志和哈希应保存在 baseline/、evidence/build/ 和 evidence/tests/。
`;

const AGENT_ROUTING_TEMPLATE = `{
  "schemaVersion": 1,
  "defaultProfile": "balanced",
  "profiles": {
    "strong": {},
    "balanced": {},
    "economy": {}
  },
  "skills": {
    "modernization-assessment": "strong",
    "business-reverse-engineering": "strong",
    "migration-planning": "strong",
    "system-mapping": "balanced",
    "business-rules-extraction": "strong",
    "version-delta-analysis": "balanced",
    "independent-verification": "strong"
  },
  "agents": {
    "business.reverse-engineering": "strong",
    "assessment.architecture": "balanced",
    "assessment.dependencies": "balanced",
    "assessment.business-rules": "balanced",
    "assessment.risks": "economy",
    "assessment.synthesis": "strong",
    "planning.sequence": "balanced",
    "planning.verification": "strong",
    "planning.operations": "balanced",
    "planning.synthesis": "strong"
  },
  "maxParallelAgents": 3,
  "maxSummaryChars": 12000
}
`;

function now(): string { return new Date().toISOString(); }

function createTask(step: WorkflowStepDefinition, at: string): WorkspaceTask {
  const enabled = step.enabled !== false;
  return {
    id: step.id, title: step.title, skill: step.skill, mode: step.mode,
    dependsOn: step.dependsOn ?? [], enabled, status: enabled ? "pending" : "blocked",
    checks: step.checks.map((check): TaskCheck => ({
      id: check.id, description: check.description, required: check.required !== false,
      status: "pending", evidence: [],
    })),
    updatedAt: at,
    notes: enabled ? [] : ["该阶段尚未启用：执行器及安全、证据前置条件尚未实现。"],
  };
}

function initialContext(rootPath: string, workflow: AgentSkill, at: string): WorkspaceContext {
  const root = resolve(rootPath);
  return {
    schemaVersion: 2,
    workspaceId: randomUUID(),
    createdAt: at,
    updatedAt: at,
    target: { root, name: basename(root) || root },
    source: {
      path: root,
      access: "read-only",
      revision: { commit: null, branch: null, dirty: null },
      scope: { kind: "unknown", include: [], exclude: [] },
    },
    intent: {
      goal: "在证据可追溯和人工审批的前提下安全理解并现代化遗留系统",
      track: "undecided",
      targetStack: null,
      constraints: [],
      nonGoals: [],
    },
    preflight: { status: "pending", artifact: ARTIFACTS.preflight },
    baseline: { status: "not-captured", artifact: ARTIFACTS.baseline, sourceRevision: null },
    workflow: { skill: workflow.name, version: workflow.version },
    status: "active",
    currentStage: "workspace-init",
    artifacts: { ...ARTIFACTS },
  };
}

function initialEntities(): InitialEntityGraph {
  return {
    schemaVersion: 1,
    generatedAt: now(),
    generator: "deterministic-ast-entity-graph",
    entities: [],
    relations: [],
    aliasIndex: {},
    stats: { entities: 0, relations: 0, files: 0, symbols: 0, unresolvedImports: 0 },
  };
}

async function persist(state: WorkspaceState): Promise<void> {
  state.context.updatedAt = now();
  state.tasks.updatedAt = state.context.updatedAt;
  await writeArtifact(state.context.target.root, ARTIFACTS.tasks, JSON.stringify(state.tasks, null, 2) + "\n");
  await writeArtifact(state.context.target.root, ARTIFACTS.context, JSON.stringify(state.context, null, 2) + "\n");
}

export async function initializeWorkspace(rootPath: string, workflow: AgentSkill): Promise<WorkspaceState> {
  const root = resolve(rootPath), at = now();
  await initializeArtifactLayout(root);
  const contextRaw = await readArtifact(root, ARTIFACTS.context);
  const tasksRaw = await readArtifact(root, ARTIFACTS.tasks);
  if ((contextRaw && !tasksRaw) || (!contextRaw && tasksRaw)) {
    throw new Error("工作区不完整：context.json 与 tasks.json 不匹配。请先备份并修复。");
  }
  if (contextRaw && tasksRaw) {
    const context = parseJsonWithSchema(contextRaw, WorkspaceContextSchema, "context.json");
    const tasks = parseJsonWithSchema(tasksRaw, TasksDocumentSchema, "tasks.json");
    const entityGraph = await readArtifact(root, ARTIFACTS.entities);
    if (context.schemaVersion !== 2 || tasks.schemaVersion !== 2 ||
        context.workflow.skill !== workflow.name || context.workflow.version !== workflow.version ||
        context.target.root !== root || !entityGraph) {
      throw new Error("现有工作区与当前结构或工作流版本不兼容。请先备份，再执行明确迁移。");
    }
    return { context, tasks };
  }

  const state: WorkspaceState = {
    context: initialContext(root, workflow, at),
    tasks: { schemaVersion: 2, updatedAt: at, tasks: workflow.steps.map((step) => createTask(step, at)) },
  };
  await writeArtifact(root, ARTIFACTS.entities, JSON.stringify(initialEntities(), null, 2) + "\n");
  await writeArtifact(root, ARTIFACTS.intent, INTENT_TEMPLATE);
  await writeArtifact(root, ARTIFACTS.preflight, PREFLIGHT_TEMPLATE);
  await writeArtifact(root, ARTIFACTS.baseline, BASELINE_TEMPLATE);
  await writeArtifact(root, ARTIFACTS.agentRouting, AGENT_ROUTING_TEMPLATE);

  const initTask = state.tasks.tasks.find((task) => task.id === "workspace-init");
  if (initTask) {
    const evidenceByCheck: Record<string, string[]> = {
      "context-created": [".legacy-modernization/context.json"],
      "tasks-created": [".legacy-modernization/tasks.json"],
      "decision-records-created": [".legacy-modernization/INTENT.md", ".legacy-modernization/PREFLIGHT.md"],
      "evidence-layout-created": [".legacy-modernization/"],
      "entities-created": [".legacy-modernization/entities.json"],
    };
    for (const check of initTask.checks) {
      check.status = "done";
      check.evidence = evidenceByCheck[check.id] ?? [".legacy-modernization/"];
      check.completedAt = now();
    }
    initTask.status = "done";
    initTask.completedAt = now();
    initTask.updatedAt = now();
  }
  await persist(state);
  return state;
}

/**
 * 显式升级已有工作区到当前工作流版本。
 * 新增阶段采用 append-only 迁移；已有审批状态会按新依赖关系失效，不会沿用旧评估。
 */
export async function migrateWorkspace(
  rootPath: string,
  workflow: AgentSkill,
): Promise<WorkspaceState> {
  const root = resolve(rootPath);
  const contextRaw = await readArtifact(root, ARTIFACTS.context);
  const tasksRaw = await readArtifact(root, ARTIFACTS.tasks);
  if (!contextRaw || !tasksRaw) {
    throw new Error("工作区不存在。请先执行 npm run dev -- init 或 shard " + root + "。");
  }
  const context = parseJsonWithSchema(contextRaw, WorkspaceContextSchema, "context.json");
  const tasks = parseJsonWithSchema(tasksRaw, TasksDocumentSchema, "tasks.json");
  if (context.schemaVersion !== 2 || tasks.schemaVersion !== 2 || context.target.root !== root) {
    throw new Error("工作区结构版本不受支持或目标路径不匹配，拒绝自动迁移。");
  }
  if (context.workflow.skill !== workflow.name) {
    throw new Error("工作区工作流与当前 Skill 不匹配：" + context.workflow.skill + " != " + workflow.name);
  }
  if (context.workflow.version > workflow.version) {
    throw new Error("工作区工作流版本高于当前程序，不能向后迁移。");
  }
  if (context.workflow.version === workflow.version) {
    return { context, tasks };
  }

  const at = now();
  const taskById = new Map(tasks.tasks.map((task) => [task.id, task]));
  for (const step of workflow.steps) {
    const existing = taskById.get(step.id);
    if (!existing) {
      const added = createTask(step, at);
      tasks.tasks.push(added);
      taskById.set(added.id, added);
      continue;
    }

    const wasEnabled = existing.enabled;
    existing.title = step.title;
    existing.skill = step.skill;
    existing.mode = step.mode;
    existing.dependsOn = step.dependsOn ?? [];
    existing.enabled = step.enabled !== false;
    if (!wasEnabled && existing.enabled && existing.status === "blocked") {
      existing.status = "pending";
      existing.notes.push("工作流升级启用该阶段；尚无本版本的执行证据。");
    }
    for (const definition of step.checks) {
      const check = existing.checks.find((item) => item.id === definition.id);
      if (check) {
        check.description = definition.description;
        check.required = definition.required !== false;
      } else {
        existing.checks.push({
          id: definition.id,
          description: definition.description,
          required: definition.required !== false,
          status: "pending",
          evidence: [],
        });
      }
    }
    existing.updatedAt = at;
  }

  context.workflow.version = workflow.version;
  context.updatedAt = at;
  tasks.updatedAt = at;
  context.status = "active";
  context.currentStage = "workspace-init";
  await persist({ context, tasks });

  // 新工作流在评估之前增加业务反向工程门禁；旧评估和计划未使用这些输入，必须失效。
  if (taskById.has("assessment")) {
    await invalidateTasksFrom(
      { context, tasks },
      "assessment",
      "工作流升级增加强制业务反向工程门禁；旧评估、计划和下游审批不能沿用。",
      ["ASSESSMENT.md", "MODERNIZATION_BRIEF.md"],
    );
  }
  return { context, tasks };
}

export async function loadWorkspace(rootPath: string): Promise<WorkspaceState> {
  const root = resolve(rootPath);
  const contextRaw = await readArtifact(root, ARTIFACTS.context);
  const tasksRaw = await readArtifact(root, ARTIFACTS.tasks);
  if (!contextRaw || !tasksRaw) throw new Error("工作区不存在。请先执行 npm run dev -- shard " + root + "。");
  const context = parseJsonWithSchema(contextRaw, WorkspaceContextSchema, "context.json");
  const tasks = parseJsonWithSchema(tasksRaw, TasksDocumentSchema, "tasks.json");
  if (context.schemaVersion !== 2 || tasks.schemaVersion !== 2) {
    throw new Error("工作区结构版本不受支持。请先备份旧工作区并完成显式迁移。");
  }
  if (context.target.root !== root) throw new Error("工作区记录的仓库路径与本次指定路径不一致");
  return { context, tasks };
}

function findTask(state: WorkspaceState, taskId: string): WorkspaceTask {
  const task = state.tasks.tasks.find((item) => item.id === taskId);
  if (!task) throw new Error("工作流未定义任务：" + taskId);
  return task;
}

function assertDependenciesDone(state: WorkspaceState, task: WorkspaceTask): void {
  if (!task.enabled || task.status === "blocked") throw new Error("该任务尚未启用：" + task.id);
  const incomplete = task.dependsOn.filter((dependency) => {
    const status = state.tasks.tasks.find((item) => item.id === dependency)?.status;
    return status !== "done" && status !== "partial";
  });
  if (incomplete.length) throw new Error("任务 " + task.id + " 尚未满足依赖：" + incomplete.join(", "));
}

export async function startTask(state: WorkspaceState, taskId: string): Promise<void> {
  const task = findTask(state, taskId);
  assertDependenciesDone(state, task);
  const partialDependencies = task.dependsOn.filter((dependency) =>
    state.tasks.tasks.find((item) => item.id === dependency)?.status === "partial");
  if (partialDependencies.length) {
    const note = "上游任务存在未覆盖内容：" + partialDependencies.join("、") + "；下游结论必须保留覆盖限制。";
    if (!task.notes.includes(note)) task.notes.push(note);
  }
  if (task.status === "done") return;
  task.status = "in_progress";
  task.startedAt ??= now();
  task.updatedAt = now();
  state.context.currentStage = taskId;
  state.context.status = "active";
  await persist(state);
}

export async function markCheckDone(
  state: WorkspaceState, taskId: string, checkId: string, evidence: string[],
): Promise<void> {
  const task = findTask(state, taskId);
  assertDependenciesDone(state, task);
  const check = task.checks.find((item) => item.id === checkId);
  if (!check) throw new Error("Task " + taskId + " 不包含检查项：" + checkId);
  if (!evidence.length || evidence.some((item) => !item.trim())) {
    throw new Error("已完成的检查必须附带证据：" + taskId + "/" + checkId);
  }
  check.status = "done";
  check.evidence = [...new Set(evidence)];
  check.completedAt = now();
  task.status = "in_progress";
  task.startedAt ??= now();
  task.updatedAt = now();
  state.context.currentStage = taskId;
  await persist(state);
}

function refreshOverallStatus(state: WorkspaceState): void {
  state.context.status = state.tasks.tasks.some((item) => item.enabled && item.status !== "done")
    ? "active" : "complete";
}

export async function completeTask(
  state: WorkspaceState, taskId: string,
  outcome: { status?: "done" | "partial" | "blocked"; note?: string } = {},
): Promise<void> {
  const task = findTask(state, taskId);
  assertDependenciesDone(state, task);
  const missing = task.checks.filter((check) => check.required && check.status !== "done");
  if (missing.length) {
    throw new Error("无法完成任务 " + taskId + "；以下必需检查尚未完成：" + missing.map((check) => check.id).join(", "));
  }
  task.status = outcome.status ?? "done";
  if (outcome.note && !task.notes.includes(outcome.note)) task.notes.push(outcome.note);
  task.completedAt = now();
  task.updatedAt = now();
  refreshOverallStatus(state);
  await persist(state);
}

/**
 * 只从与指定工件路径完全匹配的审批证据中读取摘要，防止其他审批文件的哈希被误用。
 */
export function findApprovedArtifactDigest(
  evidence: readonly string[],
  artifactName: string,
): string | undefined {
  const relativePath = artifactName.replace(/^\.legacy-modernization\//, "");
  const marker = ".legacy-modernization/" + relativePath;
  for (const item of evidence) {
    const index = item.indexOf(marker);
    if (index < 0 || (index > 0 && !/\s/.test(item[index - 1] ?? ""))) continue;
    const suffix = item.slice(index + marker.length);
    if (!/^\s+/.test(suffix)) continue;
    const digest = /^\s+sha256:([a-f0-9]{64})(?:\s|[；;]|$)/i.exec(suffix)?.[1];
    if (digest) return digest.toLowerCase();
  }
  return undefined;
}

export async function approveTask(state: WorkspaceState, taskId: string, evidence: string): Promise<void> {
  const task = findTask(state, taskId);
  if (task.mode !== "human") throw new Error("只有人工审阅任务才能由人工批准：" + taskId);
  assertDependenciesDone(state, task);
  const partialDependencies = task.dependsOn.filter((dependency) =>
    state.tasks.tasks.find((item) => item.id === dependency)?.status === "partial");
  if (partialDependencies.length) {
    const note = "人工审阅依赖部分完成的上游证据：" + partialDependencies.join("、") + "；审批时必须确认覆盖限制。";
    if (!task.notes.includes(note)) task.notes.push(note);
  }
  if (!evidence.trim()) throw new Error("人工审批必须填写非空决策记录：" + taskId);
  const requiredChecks = task.checks.filter((check) => check.required);
  if (!requiredChecks.length) throw new Error("人工审阅任务没有必需的审批检查项：" + taskId);
  for (const check of requiredChecks) {
    check.status = "done";
    check.evidence = [evidence];
    check.completedAt = now();
  }
  task.status = "done";
  task.startedAt ??= now();
  task.completedAt = now();
  task.updatedAt = now();
  state.context.currentStage = taskId;
  if (taskId === "preflight-review") {
    state.context.preflight.status = "approved";
    state.context.preflight.approvedAt = now();
  }
  refreshOverallStatus(state);
  await persist(state);
}

export function taskIsDone(state: WorkspaceState, taskId: string): boolean {
  return state.tasks.tasks.find((task) => task.id === taskId)?.status === "done";
}

export async function writeWorkspaceArtifact(state: WorkspaceState, name: string, content: string): Promise<string> {
  return writeArtifact(state.context.target.root, name, content);
}

function resetTask(task: WorkspaceTask, reason: string): void {
  task.status = task.enabled ? "pending" : "blocked";
  for (const check of task.checks) {
    check.status = "pending";
    check.evidence = [];
    delete check.completedAt;
  }
  delete task.startedAt;
  delete task.completedAt;
  task.updatedAt = now();
  if (reason && !task.notes.includes(reason)) task.notes.push(reason);
}

/** 使目标任务及其所有下游任务失效，防止旧审批被新证据沿用。 */
export async function invalidateTasksFrom(
  state: WorkspaceState, taskId: string, reason: string, artifactsToRemove: string[] = [],
): Promise<void> {
  const target = findTask(state, taskId);
  const invalidated = new Set<string>([target.id]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const task of state.tasks.tasks) {
      if (invalidated.has(task.id)) continue;
      if (task.dependsOn.some((dependency) => invalidated.has(dependency))) {
        invalidated.add(task.id);
        changed = true;
      }
    }
  }
  for (const task of state.tasks.tasks) {
    if (invalidated.has(task.id)) resetTask(task, reason);
  }
  if (invalidated.has("preflight-review")) {
    state.context.preflight.status = "pending";
    delete state.context.preflight.approvedAt;
  }
  for (const name of artifactsToRemove) await removeArtifact(state.context.target.root, name);
  state.context.currentStage = target.dependsOn.at(-1) ?? "workspace-init";
  state.context.status = "active";
  await persist(state);
}

/** 任务异常中断时撤销 in_progress 状态，确保下次执行可以重试。 */
export async function resetInProgressTasks(state: WorkspaceState, reason: string): Promise<void> {
  let changed = false;
  for (const task of state.tasks.tasks) {
    if (task.status !== "in_progress") continue;
    resetTask(task, reason);
    changed = true;
  }
  if (changed) {
    state.context.status = "active";
    await persist(state);
  }
}

/** 删除工作区根目录下的一个产物。 */
export async function removeWorkspaceArtifact(state: WorkspaceState, name: string): Promise<void> {
  await removeArtifact(state.context.target.root, name);
}
