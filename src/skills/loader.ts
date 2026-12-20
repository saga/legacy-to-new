import { lstat, readFile, realpath } from "node:fs/promises";
import { isAbsolute, relative, resolve, sep } from "node:path";
import { parseDocument } from "yaml";
import type { WorkflowStepDefinition } from "../workspace/types.js";

export interface AgentSkill {
  name: string; description: string; kind: "workflow" | "capability";
  version: number; steps: WorkflowStepDefinition[]; body: string; path: string;
}
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function validateStep(value: unknown, skillName: string): WorkflowStepDefinition {
  if (!isRecord(value)) throw new Error("Invalid workflow step in skill " + skillName);
  const { id, title, skill, mode, dependsOn, checks, enabled } = value;
  if (typeof id !== "string" || !/^[a-z0-9][a-z0-9-]*$/.test(id) ||
      typeof title !== "string" || typeof skill !== "string" ||
      !/^[a-z0-9][a-z0-9-]*$/.test(skill) ||
      !["deterministic", "llm", "human"].includes(String(mode)) || !Array.isArray(checks)) {
    throw new Error("Workflow step has invalid id, title, skill, mode, or checks in " + skillName);
  }
  const checkIds = new Set<string>();
  const normalizedChecks = checks.map((check) => {
    if (!isRecord(check) || typeof check.id !== "string" ||
        !/^[a-z0-9][a-z0-9-]*$/.test(check.id) || typeof check.description !== "string") {
      throw new Error("Workflow step " + id + " has an invalid check definition");
    }
    if (checkIds.has(check.id)) throw new Error("Workflow step " + id + " has duplicate check id: " + check.id);
    checkIds.add(check.id);
    return { id: check.id, description: check.description, ...(check.required === false ? { required: false } : {}) };
  });
  if (dependsOn !== undefined && (!Array.isArray(dependsOn) || !dependsOn.every((item) => typeof item === "string"))) {
    throw new Error("Workflow step " + id + " has invalid dependencies");
  }
  if (enabled !== undefined && typeof enabled !== "boolean") throw new Error("Workflow step " + id + " has invalid enabled flag");
  return {
    id, title, skill, mode: mode as WorkflowStepDefinition["mode"],
    ...(Array.isArray(dependsOn) ? { dependsOn: dependsOn as string[] } : {}),
    checks: normalizedChecks, ...(enabled === false ? { enabled: false } : {}),
  };
}
function pathInside(root: string, target: string): boolean {
  const relativePath = relative(root, target);
  return relativePath === "" || (!isAbsolute(relativePath) && relativePath !== ".." &&
    !relativePath.startsWith(".." + sep));
}
const MAX_SKILL_FILE_BYTES = 2 * 1024 * 1024;

export async function loadSkill(applicationRoot: string, folder: string): Promise<AgentSkill> {
  const root = resolve(applicationRoot, "skills");
  const skillDirectory = resolve(applicationRoot, folder);
  const relativePath = relative(root, skillDirectory);
  if (isAbsolute(relativePath) || relativePath === ".." || relativePath.startsWith(".." + sep)) {
    throw new Error("Skill path escapes skills directory: " + folder);
  }
  const [realRoot, realSkillDirectory] = await Promise.all([realpath(root), realpath(skillDirectory)]);
  if (!pathInside(realRoot, realSkillDirectory)) {
    throw new Error("Skill directory resolves outside skills root: " + folder);
  }
  const path = resolve(realSkillDirectory, "SKILL.md");
  const info = await lstat(path);
  if (info.isSymbolicLink() || !info.isFile()) {
    throw new Error("Skill entry must be a regular, non-symlink file: " + path);
  }
  if (info.size > MAX_SKILL_FILE_BYTES) {
    throw new Error("Skill file exceeds the " + MAX_SKILL_FILE_BYTES + " byte limit: " + path);
  }
  const realSkillFile = await realpath(path);
  if (!pathInside(realSkillDirectory, realSkillFile)) {
    throw new Error("Skill file resolves outside its skill directory: " + path);
  }
  const raw = await readFile(realSkillFile, "utf8");
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(raw);
  if (!match) throw new Error("Skill is missing YAML frontmatter: " + path);
  const document = parseDocument(match[1]!, { uniqueKeys: true, version: "1.2" });
  if (document.errors.length) {
    throw new Error("Invalid YAML frontmatter in " + path + ": " + document.errors.map((error) => error.message).join("; "));
  }
  const frontmatter: unknown = document.toJS();
  if (!isRecord(frontmatter) || typeof frontmatter.name !== "string" ||
      typeof frontmatter.description !== "string" || !isRecord(frontmatter.metadata)) {
    throw new Error("Skill frontmatter requires name, description, and metadata: " + path);
  }
  const kind = frontmatter.metadata.kind;
  if (kind !== "workflow" && kind !== "capability") throw new Error("Skill metadata.kind must be workflow or capability: " + path);
  const version = frontmatter.metadata.version === undefined ? 1 : frontmatter.metadata.version;
  if (!Number.isInteger(version) || (version as number) < 1) throw new Error("Skill metadata.version must be a positive integer: " + path);
  const steps = kind === "workflow"
    ? (Array.isArray(frontmatter.metadata.steps)
      ? frontmatter.metadata.steps.map((step) => validateStep(step, frontmatter.name as string))
      : [])
    : [];
  if (kind === "workflow" && steps.length === 0) throw new Error("Workflow skill must declare at least one step: " + path);
  return { name: frontmatter.name, description: frontmatter.description, kind, version: version as number,
    steps, body: match[2]!.trim(), path };
}
export async function loadWorkflowSkill(applicationRoot: string): Promise<AgentSkill> {
  const workflow = await loadSkill(applicationRoot, "skills/workflows/legacy-modernization");
  if (workflow.kind !== "workflow") throw new Error("legacy-modernization SKILL.md must be a workflow");
  const ids = new Set<string>(), byId = new Map<string, WorkflowStepDefinition>();
  for (const step of workflow.steps) {
    if (ids.has(step.id)) throw new Error("Duplicate workflow step id: " + step.id);
    ids.add(step.id); byId.set(step.id, step);
    const capability = await loadCapabilitySkill(applicationRoot, step.skill);
    if (step.mode === "human" && capability.name !== "human-review") {
      throw new Error("Human workflow steps must use the human-review capability Skill: " + step.id);
    }
  }
  for (const step of workflow.steps) {
    for (const dependency of step.dependsOn ?? []) {
      if (!ids.has(dependency)) throw new Error("Unknown dependency " + dependency + " in workflow step " + step.id);
      if (dependency === step.id) throw new Error("Workflow step cannot depend on itself: " + step.id);
    }
  }
  const visiting = new Set<string>(), visited = new Set<string>();
  const visit = (id: string): void => {
    if (visiting.has(id)) throw new Error("Workflow dependency cycle detected at: " + id);
    if (visited.has(id)) return;
    visiting.add(id);
    for (const dependency of byId.get(id)?.dependsOn ?? []) visit(dependency);
    visiting.delete(id); visited.add(id);
  };
  for (const id of ids) visit(id);
  return workflow;
}
export async function loadCapabilitySkill(applicationRoot: string, name: string): Promise<AgentSkill> {
  const skill = await loadSkill(applicationRoot, "skills/capabilities/" + name);
  if (skill.kind !== "capability") throw new Error("Expected a capability skill: " + name);
  return skill;
}
