import { randomUUID } from "node:crypto";
import { resolve, basename } from "node:path";
import { readArtifact, writeArtifact } from "../storage/artifacts.js";
import type { AgentSkill } from "../skills/loader.js";
import type { TaskCheck, TasksDocument, WorkspaceContext, WorkspaceTask, WorkflowStepDefinition } from "./types.js";
const ARTIFACTS = {
  context: "context.json", tasks: "tasks.json", entities: "entities.json", ast: "ast.json",
  discovery: "discovery.json", assessment: "assessment.md", migrationPlan: "migration-plan.md",
} as const;
export interface WorkspaceState { context: WorkspaceContext; tasks: TasksDocument; }
interface InitialEntityGraph {
  schemaVersion: 1; generatedAt: string; generator: "deterministic-ast-entity-graph";
  entities: unknown[]; relations: unknown[]; aliasIndex: Record<string, string[]>;
  stats: { entities: number; relations: number; files: number; symbols: number; unresolvedImports: number };
}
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
    notes: enabled ? [] : ["Disabled by workflow skill; execution must not be enabled until its safety prerequisites are implemented."],
  };
}
function initialContext(rootPath: string, workflow: AgentSkill, at: string): WorkspaceContext {
  const root = resolve(rootPath);
  return {
    schemaVersion: 1, workspaceId: randomUUID(), createdAt: at, updatedAt: at,
    target: { root, name: basename(root) || root }, workflow: { skill: workflow.name, version: workflow.version },
    status: "active", currentStage: "workspace-init", artifacts: { ...ARTIFACTS },
  };
}
function initialEntities(): InitialEntityGraph {
  return { schemaVersion: 1, generatedAt: now(), generator: "deterministic-ast-entity-graph",
    entities: [], relations: [], aliasIndex: {},
    stats: { entities: 0, relations: 0, files: 0, symbols: 0, unresolvedImports: 0 } };
}
async function persist(state: WorkspaceState): Promise<void> {
  state.context.updatedAt = now();
  state.tasks.updatedAt = state.context.updatedAt;
  await writeArtifact(state.context.target.root, ARTIFACTS.tasks, JSON.stringify(state.tasks, null, 2) + "\n");
  await writeArtifact(state.context.target.root, ARTIFACTS.context, JSON.stringify(state.context, null, 2) + "\n");
}
export async function initializeWorkspace(rootPath: string, workflow: AgentSkill): Promise<WorkspaceState> {
  const root = resolve(rootPath), at = now();
  const contextRaw = await readArtifact(root, ARTIFACTS.context), tasksRaw = await readArtifact(root, ARTIFACTS.tasks);
  if ((contextRaw && !tasksRaw) || (!contextRaw && tasksRaw)) {
    throw new Error("Working folder is incomplete (context.json/tasks.json mismatch); back it up and repair it before continuing.");
  }
  if (contextRaw && tasksRaw) {
    const context = JSON.parse(contextRaw) as WorkspaceContext, tasks = JSON.parse(tasksRaw) as TasksDocument;
    const entityGraph = await readArtifact(root, ARTIFACTS.entities);
    if (context.schemaVersion !== 1 || tasks.schemaVersion !== 1 ||
        context.workflow.skill !== workflow.name || context.workflow.version !== workflow.version ||
        context.target.root !== root || !entityGraph) {
      throw new Error("Existing working folder is incomplete or incompatible with this target/workflow; back it up before upgrading.");
    }
    return { context, tasks };
  }
  const state: WorkspaceState = {
    context: initialContext(root, workflow, at),
    tasks: { schemaVersion: 1, updatedAt: at, tasks: workflow.steps.map((step) => createTask(step, at)) },
  };
  await writeArtifact(root, ARTIFACTS.entities, JSON.stringify(initialEntities(), null, 2) + "\n");
  for (const check of state.tasks.tasks.find((task) => task.id === "workspace-init")?.checks ?? []) {
    check.status = "done";
    check.evidence = [".legacy-modernization/context.json", ".legacy-modernization/tasks.json", ".legacy-modernization/entities.json"];
    check.completedAt = now();
  }
  const initTask = state.tasks.tasks.find((task) => task.id === "workspace-init");
  if (initTask) { initTask.status = "done"; initTask.completedAt = now(); initTask.updatedAt = now(); }
  await persist(state);
  return state;
}
export async function loadWorkspace(rootPath: string): Promise<WorkspaceState> {
  const root = resolve(rootPath);
  const contextRaw = await readArtifact(root, ARTIFACTS.context), tasksRaw = await readArtifact(root, ARTIFACTS.tasks);
  if (!contextRaw || !tasksRaw) throw new Error("Working folder is missing. Run 'legacy-to-new init " + root + "' first.");
  const context = JSON.parse(contextRaw) as WorkspaceContext, tasks = JSON.parse(tasksRaw) as TasksDocument;
  if (context.schemaVersion !== 1 || tasks.schemaVersion !== 1) throw new Error("Unsupported working-folder schema version");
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
  task.status = "in_progress"; task.startedAt ??= now(); task.updatedAt = now();
  state.context.currentStage = taskId; state.context.status = "active";
  await persist(state);
}
export async function markCheckDone(state: WorkspaceState, taskId: string, checkId: string, evidence: string[]): Promise<void> {
  const task = findTask(state, taskId);
  assertDependenciesDone(state, task);
  const check = task.checks.find((item) => item.id === checkId);
  if (!check) throw new Error("Task " + taskId + " has no check: " + checkId);
  if (!evidence.length || evidence.some((item) => !item.trim())) throw new Error("Completed checks must have non-empty evidence: " + taskId + "/" + checkId);
  check.status = "done"; check.evidence = [...new Set(evidence)]; check.completedAt = now();
  task.status = "in_progress"; task.startedAt ??= now(); task.updatedAt = now();
  state.context.currentStage = taskId; await persist(state);
}
function refreshOverallStatus(state: WorkspaceState): void {
  state.context.status = state.tasks.tasks.some((item) => item.enabled && item.status !== "done")
    ? "active" : "complete";
}
export async function completeTask(state: WorkspaceState, taskId: string): Promise<void> {
  const task = findTask(state, taskId);
  assertDependenciesDone(state, task);
  const missing = task.checks.filter((check) => check.required && check.status !== "done");
  if (missing.length) throw new Error("Cannot complete " + taskId + "; required checks remain: " + missing.map((check) => check.id).join(", "));
  task.status = "done"; task.completedAt = now(); task.updatedAt = now();
  refreshOverallStatus(state);
  await persist(state);
}
export async function approveTask(
  state: WorkspaceState, taskId: "assessment-review" | "migration-plan-review", evidence: string,
): Promise<void> {
  const task = findTask(state, taskId);
  assertDependenciesDone(state, task);
  const checkId = taskId === "assessment-review" ? "assessment-approved" : "plan-approved";
  const check = task.checks.find((item) => item.id === checkId);
  if (!check) throw new Error("Approval check is missing for " + taskId);
  check.status = "done"; check.evidence = [evidence]; check.completedAt = now();
  task.status = "done"; task.startedAt ??= now(); task.completedAt = now(); task.updatedAt = now();
  state.context.currentStage = taskId;
  refreshOverallStatus(state);
  await persist(state);
}
export function taskIsDone(state: WorkspaceState, taskId: string): boolean {
  return state.tasks.tasks.find((task) => task.id === taskId)?.status === "done";
}
export async function writeWorkspaceArtifact(state: WorkspaceState, name: string, content: string): Promise<string> {
  return writeArtifact(state.context.target.root, name, content);
}
