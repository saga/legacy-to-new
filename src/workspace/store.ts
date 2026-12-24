import { randomUUID } from "node:crypto";
import { hostname } from "node:os";
import { resolve, basename } from "node:path";
import { z } from "zod";
import { initializeArtifactLayout, readArtifact, writeArtifact, removeArtifact } from "../storage/artifacts.js";
import { withWorkspaceLock } from "../storage/workspace-lock.js";
import type { AgentSkill } from "../skills/loader.js";
import type { TaskCheck, TasksDocument, WorkspaceContext, WorkspaceTask, WorkflowStepDefinition } from "./types.js";
import { parseJsonWithSchema, TasksDocumentSchema, WorkspaceContextSchema } from "../contracts/index.js";

const ARTIFACTS = {
  context: "context.json",
  state: "workspace-state.json",
  tasks: "tasks.json",
  intent: "INTENT.md",
  preflight: "PREFLIGHT.md",
  baseline: "BASELINE.md",
  ast: "ast.json",
  discovery: "discovery.json",
  assessment: "ASSESSMENT.md",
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

export interface WorkspaceState { context: WorkspaceContext; tasks: TasksDocument; revision: number; }

const WorkspaceStateSnapshotSchema = z.object({
  schemaVersion: z.literal(1),
  revision: z.number().int().nonnegative(),
  context: WorkspaceContextSchema,
  tasks: TasksDocumentSchema,
});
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

async function persist(state: WorkspaceState): Promise<void> {
  state.context.updatedAt = now();
  state.tasks.updatedAt = state.context.updatedAt;
  state.revision = (state.revision ?? 0) + 1;
  // The envelope is the canonical, single-file commit point. The legacy files remain
  // readable mirrors for tooling, but loaders never assemble state from two generations.
  await writeArtifact(state.context.target.root, ARTIFACTS.state, JSON.stringify({
    schemaVersion: 1, revision: state.revision, context: state.context, tasks: state.tasks,
  }, null, 2) + "\n");
  await writeArtifact(state.context.target.root, ARTIFACTS.tasks, JSON.stringify(state.tasks, null, 2) + "\n");
  await writeArtifact(state.context.target.root, ARTIFACTS.context, JSON.stringify(state.context, null, 2) + "\n");
}

async function loadWorkspaceUnlocked(root: string): Promise<WorkspaceState> {
  const snapshotRaw = await readArtifact(root, ARTIFACTS.state);
  if (snapshotRaw) {
    const snapshot = parseJsonWithSchema(snapshotRaw, WorkspaceStateSnapshotSchema, "workspace-state.json");
    if (snapshot.context.target.root !== root) throw new Error("工作区记录的仓库路径与本次指定路径不一致");
    return { context: snapshot.context, tasks: snapshot.tasks, revision: snapshot.revision };
  }
  const contextRaw = await readArtifact(root, ARTIFACTS.context);
  const tasksRaw = await readArtifact(root, ARTIFACTS.tasks);
  if (!contextRaw || !tasksRaw) throw new Error("工作区不存在。请先执行 npm run dev -- init 或 shard。");
  const context = parseJsonWithSchema(contextRaw, WorkspaceContextSchema, "context.json");
  const tasks = parseJsonWithSchema(tasksRaw, TasksDocumentSchema, "tasks.json");
  if (context.target.root !== root) throw new Error("工作区记录的仓库路径与本次指定路径不一致");
  return { context, tasks, revision: 0 };
}

async function mutateLatestWorkspace<T>(
  state: WorkspaceState,
  mutation: (latest: WorkspaceState) => Promise<T> | T,
): Promise<T> {
  const root = resolve(state.context.target.root);
  let result!: T;
  await withWorkspaceLock(root, async () => {
    const latest = await loadWorkspaceUnlocked(root);
    result = await mutation(latest);
    await persist(latest);
    state.context = latest.context;
    state.tasks = latest.tasks;
    state.revision = latest.revision;
  });
  return result;
}

const TASK_LEASE_MS = 120_000;
const TASK_HEARTBEAT_MS = 20_000;
const heartbeatTimers = new Map<string, NodeJS.Timeout>();

function heartbeatKey(root: string, taskId: string): string {
  return resolve(root) + "::" + taskId;
}

function clearTaskHeartbeat(root: string, taskId: string): void {
  const key = heartbeatKey(root, taskId);
  const timer = heartbeatTimers.get(key);
  if (timer) clearInterval(timer);
  heartbeatTimers.delete(key);
}

function processIsAlive(host: string, pid: number): boolean {
  if (host !== hostname()) return true; // Remote leases fail closed; shared-FS coordination is unsupported.
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return !!error && typeof error === "object" && "code" in error && error.code !== "ESRCH";
  }
}

function startTaskHeartbeat(root: string, taskId: string, leaseId: string): void {
  clearTaskHeartbeat(root, taskId);
  const key = heartbeatKey(root, taskId);
  const timer = setInterval(() => {
    void withWorkspaceLock(root, async () => {
      const latest = await loadWorkspaceUnlocked(resolve(root));
      const task = latest.tasks.tasks.find((item) => item.id === taskId);
      if (!task?.lease || task.lease.id !== leaseId) {
        clearTaskHeartbeat(root, taskId);
        return;
      }
      task.lease.heartbeatAt = now();
      task.lease.expiresAt = new Date(Date.now() + TASK_LEASE_MS).toISOString();
      task.updatedAt = now();
      await persist(latest);
    }).catch(() => undefined);
  }, TASK_HEARTBEAT_MS);
  timer.unref();
  heartbeatTimers.set(key, timer);
}

function assertLeaseOwner(current: WorkspaceTask, caller: WorkspaceTask): void {
  if (!current.lease) {
    if (caller.lease) throw new Error("任务租约已失效：" + current.id);
    return;
  }
  if (current.lease.host !== hostname() || current.lease.pid !== process.pid ||
      caller.lease?.id !== current.lease.id) {
    throw new Error("当前执行器不拥有任务租约，拒绝提交过期或其他 Agent 的结果：" + current.id);
  }
}


export async function initializeWorkspace(rootPath: string, workflow: AgentSkill): Promise<WorkspaceState> {
  const root = resolve(rootPath), at = now();
  await initializeArtifactLayout(root);
  return withWorkspaceLock(root, async () => {
    const contextRaw = await readArtifact(root, ARTIFACTS.context);
    const tasksRaw = await readArtifact(root, ARTIFACTS.tasks);
    if ((contextRaw && !tasksRaw) || (!contextRaw && tasksRaw)) {
      throw new Error("工作区不完整：context.json 与 tasks.json 不匹配。请先备份并修复。");
    }
    if (contextRaw && tasksRaw) {
      const existing = await loadWorkspaceUnlocked(root);
      if (existing.context.schemaVersion !== 2 || existing.tasks.schemaVersion !== 2 ||
          existing.context.workflow.skill !== workflow.name || existing.context.workflow.version !== workflow.version ||
          existing.context.target.root !== root) {
        throw new Error("现有工作区与当前结构或工作流版本不兼容。请先备份，再执行明确迁移。");
      }
      return existing;
    }

    const state: WorkspaceState = {
      context: initialContext(root, workflow, at),
      tasks: { schemaVersion: 2, updatedAt: at, tasks: workflow.steps.map((step) => createTask(step, at)) },
      revision: 0,
    };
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
  });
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
  return withWorkspaceLock(root, async () => {
    const contextRaw = await readArtifact(root, ARTIFACTS.context);
    const tasksRaw = await readArtifact(root, ARTIFACTS.tasks);
    if (!contextRaw || !tasksRaw) {
      throw new Error("工作区不存在。请先执行 npm run dev -- init 或 shard " + root + "。");
    }
    const state = await loadWorkspaceUnlocked(root);
    const { context, tasks } = state;
    if (context.schemaVersion !== 2 || tasks.schemaVersion !== 2 || context.target.root !== root) {
      throw new Error("工作区结构版本不受支持或目标路径不匹配，拒绝自动迁移。");
    }
    if (context.workflow.skill !== workflow.name) {
      throw new Error("工作区工作流与当前 Skill 不匹配：" + context.workflow.skill + " != " + workflow.name);
    }
    const previousWorkflowVersion = context.workflow.version;
    if (context.workflow.version > workflow.version) {
      throw new Error("工作区工作流版本高于当前程序，不能向后迁移。");
    }
    if (context.workflow.version === workflow.version) return state;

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
      existing.checks = existing.checks.filter((check) =>
        step.checks.some((definition) => definition.id === check.id));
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
            id: definition.id, description: definition.description,
            required: definition.required !== false, status: "pending", evidence: [],
          });
        }
      }
      // A task from an earlier process version cannot keep a lease created under the old workflow.
      if (existing.status === "in_progress" && !existing.lease) resetTask(existing, "工作流迁移时发现旧版未带租约的 in_progress 状态；已恢复为待执行。");
      existing.updatedAt = at;
    }

    context.workflow.version = workflow.version;
    context.artifacts = { ...ARTIFACTS };
    context.updatedAt = at;
    tasks.updatedAt = at;
    context.status = "active";
    context.currentStage = "workspace-init";

    if (previousWorkflowVersion < 7 && taskById.has("entity-graph")) {
      // v7 移除根目录 EntityGraph 副本；旧图及其下游审批必须重新生成。
      await invalidateTasksInState(
        state, "entity-graph",
        "工作流 v7 改为只持久化 CodeEvidenceGraph；必须重新生成统一图并重新完成预检。",
        [
          "BUSINESS_CONTEXT.md", "BUSINESS_LOGIC.md", "BUSINESS_TRACEABILITY.json", "BUSINESS_SCENARIOS.md",
          "BUSINESS_GAPS.md", "BUSINESS_FUNCTIONS.json", "BUSINESS_FUNCTIONS_REVIEW.md", "BUSINESS_ARTIFACTS.json",
          "code-evidence-graph.json", "coverage-ledger.json", "semantic-analysis-queue.json",
          "semantic-pre-analysis.json", "SEMANTIC_PREANALYSIS_REVIEW.md", "semantic-graph.json",
          "ASSESSMENT.md", "MODERNIZATION_BRIEF.md",
        ],
      );
      await removeArtifact(root, "entities.json");
      await removeArtifact(root, "semantic-graph.json");
      await persist(state);
    } else {
      await persist(state);
      // 其他工作流升级仍使旧评估与下游审批失效。
      if (taskById.has("assessment")) {
        await invalidateTasksInState(
          state, "assessment",
          "工作流升级增加新的证据与独立审核要求；旧评估、计划和下游审批不能沿用。",
          ["ASSESSMENT.md", "MODERNIZATION_BRIEF.md"],
        );
        await persist(state);
      }
    }
    return state;
  });
}

export async function loadWorkspace(rootPath: string): Promise<WorkspaceState> {
  return loadWorkspaceUnlocked(resolve(rootPath));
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

/** 注册并持久化动态任务；startTask 不会接受只存在于进程内存中的任务。 */
export async function registerTask(state: WorkspaceState, definition: WorkspaceTask): Promise<void> {
  await mutateLatestWorkspace(state, (latest) => {
    const existing = latest.tasks.tasks.find((item) => item.id === definition.id);
    if (!existing) {
      latest.tasks.tasks.push({
        ...definition,
        checks: definition.checks.map((check) => ({ ...check, evidence: [...check.evidence] })),
        dependsOn: [...definition.dependsOn],
        notes: [...definition.notes],
      });
      return;
    }
    if (existing.lease) throw new Error("动态任务仍由执行器持有租约：" + definition.id);
    resetTask(existing, "重新生成转换任务；旧验证和 Advisor 结论不能沿用。");
    existing.title = definition.title;
    existing.skill = definition.skill;
    existing.mode = definition.mode;
    existing.dependsOn = [...definition.dependsOn];
    existing.enabled = definition.enabled;
    existing.checks = definition.checks.map((check) => ({ ...check, evidence: [...check.evidence] }));
    existing.notes = [...new Set([...existing.notes, ...definition.notes])];
    existing.updatedAt = now();
  });
}

export async function startTask(state: WorkspaceState, taskId: string): Promise<void> {
  let leaseId: string | undefined;
  await mutateLatestWorkspace(state, (latest) => {
    const task = findTask(latest, taskId);
    const callerTask = state.tasks.tasks.find((item) => item.id === taskId);
    if (task.status === "done") return;
    // Reject disabled or dependency-blocked tasks before checking the workspace-wide
    // single-writer task invariant, so callers receive the actual precondition failure.
    assertDependenciesDone(latest, task);

    // One active workflow stage per workspace. Specialist agents may still fan out in
    // parallel inside that stage; independent CLI processes may not mutate adjacent stages.
    for (const other of latest.tasks.tasks) {
      if (other.id === taskId || other.status !== "in_progress") continue;
      if (other.lease && processIsAlive(other.lease.host, other.lease.pid)) {
        throw new Error("工作区已有阶段正在执行：" + other.id + "（" +
          other.lease.owner + "）。请等待该阶段完成或确认执行进程已退出。");
      }
      resetTask(other, "检测到前一执行器已退出；任务状态已恢复，可重新执行。");
      clearTaskHeartbeat(latest.context.target.root, other.id);
    }

    if (task.status === "in_progress") {
      if (task.lease && task.lease.host === hostname() && task.lease.pid === process.pid &&
          callerTask?.lease?.id === task.lease.id) {
        leaseId = task.lease.id;
        return;
      }
      if (task.lease && processIsAlive(task.lease.host, task.lease.pid)) {
        throw new Error("任务已由另一执行器持有：" + taskId + "（" +
          task.lease.owner + "）。拒绝并发重复执行。");
      }
      resetTask(task, "检测到上次执行进程已退出或旧版任务没有租约；已恢复后重试。");
    }

    const partialDependencies = task.dependsOn.filter((dependency) =>
      latest.tasks.tasks.find((item) => item.id === dependency)?.status === "partial");
    if (partialDependencies.length) {
      const note = "上游任务存在未覆盖内容：" + partialDependencies.join("、") + "；下游结论必须保留覆盖限制。";
      if (!task.notes.includes(note)) task.notes.push(note);
    }
    const at = now();
    task.status = "in_progress";
    task.startedAt ??= at;
    task.updatedAt = at;
    task.attempt = (task.attempt ?? 0) + 1;
    leaseId = randomUUID();
    task.lease = {
      id: leaseId,
      owner: `pid:${process.pid}/${leaseId.slice(0, 8)}`,
      host: hostname(),
      pid: process.pid,
      acquiredAt: at,
      heartbeatAt: at,
      expiresAt: new Date(Date.now() + TASK_LEASE_MS).toISOString(),
    };
    latest.context.currentStage = taskId;
    latest.context.status = "active";
  });
  if (leaseId) startTaskHeartbeat(state.context.target.root, taskId, leaseId);
}

export async function markCheckPending(
  state: WorkspaceState, taskId: string, checkId: string, reason: string,
): Promise<void> {
  await mutateLatestWorkspace(state, (latest) => {
    const task = findTask(latest, taskId);
    const callerTask = state.tasks.tasks.find((item) => item.id === taskId) ?? task;
    assertLeaseOwner(task, callerTask);
    if (task.lease) throw new Error("任务仍由执行器持有租约，不能重置审查检查项：" + taskId);
    const check = task.checks.find((item) => item.id === checkId);
    if (!check) throw new Error("Task " + taskId + " 不包含检查项：" + checkId);
    check.status = "pending";
    check.evidence = [];
    delete check.completedAt;
    if (task.status === "done") task.status = "partial";
    if (reason && !task.notes.includes(reason)) task.notes.push(reason);
    task.updatedAt = now();
    refreshOverallStatus(latest);
  });
}

export async function markCheckDone(
  state: WorkspaceState, taskId: string, checkId: string, evidence: string[],
): Promise<void> {
  if (!evidence.length || evidence.some((item) => !item.trim())) {
    throw new Error("已完成的检查必须附带证据：" + taskId + "/" + checkId);
  }
  await mutateLatestWorkspace(state, (latest) => {
    const task = findTask(latest, taskId);
    const callerTask = state.tasks.tasks.find((item) => item.id === taskId) ?? task;
    assertLeaseOwner(task, callerTask);
    assertDependenciesDone(latest, task);
    const check = task.checks.find((item) => item.id === checkId);
    if (!check) throw new Error("Task " + taskId + " 不包含检查项：" + checkId);
    check.status = "done";
    check.evidence = [...new Set(evidence)];
    check.completedAt = now();
    task.status = "in_progress";
    task.startedAt ??= now();
    task.updatedAt = now();
    latest.context.currentStage = taskId;
  });
}

function refreshOverallStatus(state: WorkspaceState): void {
  state.context.status = state.tasks.tasks.some((item) => item.enabled && item.status !== "done")
    ? "active" : "complete";
}

export async function completeTask(
  state: WorkspaceState, taskId: string,
  outcome: { status?: "done" | "partial" | "blocked"; note?: string } = {},
): Promise<void> {
  await mutateLatestWorkspace(state, (latest) => {
    const task = findTask(latest, taskId);
    const callerTask = state.tasks.tasks.find((item) => item.id === taskId) ?? task;
    assertLeaseOwner(task, callerTask);
    assertDependenciesDone(latest, task);
    const missing = task.checks.filter((check) => check.required && check.status !== "done");
    if (missing.length) {
      throw new Error("无法完成任务 " + taskId + "；以下必需检查尚未完成：" + missing.map((check) => check.id).join(", "));
    }
    task.status = outcome.status ?? "done";
    if (outcome.note && !task.notes.includes(outcome.note)) task.notes.push(outcome.note);
    task.completedAt = now();
    task.updatedAt = now();
    delete task.lease;
    refreshOverallStatus(latest);
  });
  clearTaskHeartbeat(state.context.target.root, taskId);
}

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
  if (!evidence.trim()) throw new Error("人工审批必须填写非空决策记录：" + taskId);
  await mutateLatestWorkspace(state, (latest) => {
    const task = findTask(latest, taskId);
    if (task.lease) throw new Error("任务仍由执行器持有租约，不能同时人工批准：" + taskId);
    if (task.mode !== "human") throw new Error("只有人工审阅任务才能由人工批准：" + taskId);
    assertDependenciesDone(latest, task);
    const partialDependencies = task.dependsOn.filter((dependency) =>
      latest.tasks.tasks.find((item) => item.id === dependency)?.status === "partial");
    if (partialDependencies.length) {
      const note = "人工审阅依赖部分完成的上游证据：" + partialDependencies.join("、") + "；审批时必须确认覆盖限制。";
      if (!task.notes.includes(note)) task.notes.push(note);
    }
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
    latest.context.currentStage = taskId;
    if (taskId === "preflight-review") {
      latest.context.preflight.status = "approved";
      latest.context.preflight.approvedAt = now();
    }
    refreshOverallStatus(latest);
  });
}

function resetTask(task: WorkspaceTask, reason: string): void {
  task.status = task.enabled ? "pending" : "blocked";
  for (const check of task.checks) {
    check.status = "pending";
    check.evidence = [];
    delete check.completedAt;
  }
  delete task.lease;
  delete task.startedAt;
  delete task.completedAt;
  task.updatedAt = now();
  if (reason && !task.notes.includes(reason)) task.notes.push(reason);
}

async function invalidateTasksInState(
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
    if (invalidated.has(task.id)) {
      resetTask(task, reason);
      clearTaskHeartbeat(state.context.target.root, task.id);
    }
  }
  if (invalidated.has("preflight-review")) {
    state.context.preflight.status = "pending";
    delete state.context.preflight.approvedAt;
  }
  for (const name of artifactsToRemove) await removeArtifact(state.context.target.root, name);
  state.context.currentStage = target.dependsOn.at(-1) ?? "workspace-init";
  state.context.status = "active";
}

/** 使目标任务及其所有下游任务失效，防止旧审批被新证据沿用。 */
export async function invalidateTasksFrom(
  state: WorkspaceState, taskId: string, reason: string, artifactsToRemove: string[] = [],
): Promise<void> {
  await mutateLatestWorkspace(state, (latest) =>
    invalidateTasksInState(latest, taskId, reason, artifactsToRemove));
}

/** 显式恢复命令；调用方应先确认对应进程已经停止。 */
export async function resetInProgressTasks(state: WorkspaceState, reason: string): Promise<void> {
  await mutateLatestWorkspace(state, (latest) => {
    let changed = false;
    for (const task of latest.tasks.tasks) {
      if (task.status !== "in_progress") continue;
      resetTask(task, reason);
      clearTaskHeartbeat(latest.context.target.root, task.id);
      changed = true;
    }
    if (changed) latest.context.status = "active";
  });
}

export function taskIsDone(state: WorkspaceState, taskId: string): boolean {
  return state.tasks.tasks.find((task) => task.id === taskId)?.status === "done";
}

export async function writeWorkspaceArtifact(state: WorkspaceState, name: string, content: string): Promise<string> {
  return writeArtifact(state.context.target.root, name, content);
}

/** 删除工作区根目录下的一个产物。 */
export async function removeWorkspaceArtifact(state: WorkspaceState, name: string): Promise<void> {
  await removeArtifact(state.context.target.root, name);
}
