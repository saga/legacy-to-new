import { randomUUID } from "node:crypto";
import { resolve, basename } from "node:path";
import { initializeArtifactLayout, readArtifact, writeArtifact } from "../storage/artifacts.js";
import type { AgentSkill } from "../skills/loader.js";
import type { TaskCheck, TasksDocument, WorkspaceContext, WorkspaceTask, WorkflowStepDefinition } from "./types.js";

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

const INTENT_TEMPLATE = `# Engagement intent

**System:** UNANSWERED
**Business problem:** UNANSWERED
**Desired outcomes:** UNANSWERED
**Preferred modernization track:** undecided (uplift / transform / reimagine / rehost / replace / investigate)
**Target stack or platform:** UNANSWERED
**Constraints:** UNANSWERED
**Non-goals:** UNANSWERED
**Business / technical owner:** UNANSWERED

This file captures human intent. It is not inferred from repository contents. Update it before approving preflight.
`;

const PREFLIGHT_TEMPLATE = `# Modernization preflight

Complete every field with the system owner. Replace each UNANSWERED with an answer or an explicit NOT APPLICABLE — reason. The CLI blocks approval while unanswered markers remain.

## Source and scope

- **Source repository / path:** UNANSWERED
- **Pinned source revision (commit/tag):** UNANSWERED
- **Is this the whole system or a slice? (whole / slice):** UNANSWERED
- **Included paths / modules:** UNANSWERED
- **Excluded paths / modules:** UNANSWERED
- **Approximate physical/logical LOC, source-file count, and measurement method:** UNANSWERED
- **Number of repositories/submodules and top-level module/package boundaries:** UNANSWERED
- **Generated/vendor/third-party code classification and exclusion policy:** UNANSWERED
- **Database schemas, stored procedures, copybooks/record layouts, files, queues, jobs, and other non-code assets in scope:** UNANSWERED
- **Available architecture maps, CODEOWNERS, module owners, and business capability owners:** UNANSWERED
- **Source may be modified during discovery? (must be no):** NO — read-only
- **Protected / off-limits paths, data, and actions:** UNANSWERED

## Environment and toolchain

- **Can this environment build the exact source revision? (yes / no / unknown):** UNANSWERED
- **Can this environment run the relevant tests? (yes / no / unknown):** UNANSWERED
- **Required runtimes, compilers, package managers, and versions:** UNANSWERED
- **Custom build/test scripts or infrastructure:** UNANSWERED
- **Network, credentials, services, or hardware dependencies:** UNANSWERED
- **Availability of compiler/LSP indexes, static-analysis tools, sanitized runtime traces, job histories, and data-lineage evidence:** UNANSWERED
- **Have any build/install/test commands been run? If yes, list exact commands and evidence:** UNANSWERED

## History and ownership

- **Previous modernization / migration attempts and outcomes:** UNANSWERED
- **Known incidents, critical edge cases, or behaviour traps:** UNANSWERED
- **Business-critical journeys, transaction/job families, service levels, and peak/blackout windows:** UNANSWERED
- **Business owner and technical contact (role/team is sufficient):** UNANSWERED
- **Approval constraints and decision makers:** UNANSWERED

## Human decision

- **Approved analysis boundary:** UNANSWERED
- **Permitted analysis actions:** read-only inventory, static parsing, and evidence extraction unless explicitly expanded here.
- **Prohibited actions:** source edits, dependency installation, build/test execution, deployment, and production access unless separately approved.
- **Reviewer decision / notes:** UNANSWERED
- **Reviewer role and approval date:** UNANSWERED

No build, install, test, migration, or deployment command is implied to be authorized by completing this form. Each such operation requires a separately approved plan and isolated execution design.
`;

const BASELINE_TEMPLATE = `# Legacy baseline

**Status:** NOT CAPTURED
**Source revision:** UNANSWERED
**Environment / toolchain fingerprint:** UNANSWERED

No build or test has been run by workspace initialization. Capture a reproducible baseline only after the plan explicitly authorizes the exact commands, working copy, environment, and side effects. Preserve raw logs and hashes under baseline/ and evidence/build/ / evidence/tests/.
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
    "migration-planning": "strong",
    "system-mapping": "balanced",
    "business-rules-extraction": "strong",
    "version-delta-analysis": "balanced",
    "independent-verification": "strong"
  },
  "agents": {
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
  "maxSummaryChars": 6000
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
    notes: enabled ? [] : ["Disabled by workflow Skill; its runner and safety/evidence prerequisites are not implemented."],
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
      goal: "Understand and modernize the legacy system safely",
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
    throw new Error("Working folder is incomplete (context.json/tasks.json mismatch); back it up and repair it before continuing.");
  }
  if (contextRaw && tasksRaw) {
    const context = JSON.parse(contextRaw) as WorkspaceContext;
    const tasks = JSON.parse(tasksRaw) as TasksDocument;
    const entityGraph = await readArtifact(root, ARTIFACTS.entities);
    if (context.schemaVersion !== 2 || tasks.schemaVersion !== 2 ||
        context.workflow.skill !== workflow.name || context.workflow.version !== workflow.version ||
        context.target.root !== root || !entityGraph) {
      throw new Error("Existing working folder is incompatible with schema/workflow v2; back it up and migrate it explicitly before continuing.");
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

export async function loadWorkspace(rootPath: string): Promise<WorkspaceState> {
  const root = resolve(rootPath);
  const contextRaw = await readArtifact(root, ARTIFACTS.context);
  const tasksRaw = await readArtifact(root, ARTIFACTS.tasks);
  if (!contextRaw || !tasksRaw) throw new Error("Working folder is missing. Run 'legacy-to-new init " + root + "' first.");
  const context = JSON.parse(contextRaw) as WorkspaceContext;
  const tasks = JSON.parse(tasksRaw) as TasksDocument;
  if (context.schemaVersion !== 2 || tasks.schemaVersion !== 2) {
    throw new Error("Unsupported working-folder schema version; schema v2 is required. Back up and explicitly migrate older workspaces.");
  }
  if (context.target.root !== root) throw new Error("Working folder target root does not match the requested repository");
  return { context, tasks };
}

function findTask(state: WorkspaceState, taskId: string): WorkspaceTask {
  const task = state.tasks.tasks.find((item) => item.id === taskId);
  if (!task) throw new Error("Workflow does not define task: " + taskId);
  return task;
}

function assertDependenciesDone(state: WorkspaceState, task: WorkspaceTask): void {
  if (!task.enabled || task.status === "blocked") throw new Error("Task is disabled by the workflow skill: " + task.id);
  const incomplete = task.dependsOn.filter((dependency) =>
    state.tasks.tasks.find((item) => item.id === dependency)?.status !== "done");
  if (incomplete.length) throw new Error("Task " + task.id + " is blocked by: " + incomplete.join(", "));
}

export async function startTask(state: WorkspaceState, taskId: string): Promise<void> {
  const task = findTask(state, taskId);
  assertDependenciesDone(state, task);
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
  if (!check) throw new Error("Task " + taskId + " has no check: " + checkId);
  if (!evidence.length || evidence.some((item) => !item.trim())) {
    throw new Error("Completed checks must have non-empty evidence: " + taskId + "/" + checkId);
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

export async function completeTask(state: WorkspaceState, taskId: string): Promise<void> {
  const task = findTask(state, taskId);
  assertDependenciesDone(state, task);
  const missing = task.checks.filter((check) => check.required && check.status !== "done");
  if (missing.length) {
    throw new Error("Cannot complete " + taskId + "; required checks remain: " + missing.map((check) => check.id).join(", "));
  }
  task.status = "done";
  task.completedAt = now();
  task.updatedAt = now();
  refreshOverallStatus(state);
  await persist(state);
}

export async function approveTask(state: WorkspaceState, taskId: string, evidence: string): Promise<void> {
  const task = findTask(state, taskId);
  if (task.mode !== "human") throw new Error("Only a human-review task can be approved: " + taskId);
  assertDependenciesDone(state, task);
  if (!evidence.trim()) throw new Error("Human approval requires a non-empty decision record: " + taskId);
  const requiredChecks = task.checks.filter((check) => check.required);
  if (!requiredChecks.length) throw new Error("Human-review task has no required approval checks: " + taskId);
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
