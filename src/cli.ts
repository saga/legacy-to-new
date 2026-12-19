#!/usr/bin/env node
import { createHash } from "node:crypto";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfig } from "./config.js";
import { createAgentProvider } from "./agents/factory.js";
import { createAgentResolver, loadAgentRouting } from "./agents/routing.js";
import { analyzeRepositoryAst, type AstSnapshot } from "./discovery/ast.js";
import { buildEntityGraph, type EntityGraph } from "./discovery/entity-graph.js";
import { runShardedAnalysis } from "./discovery/shards.js";
import { buildSemanticGraph, type SemanticGraph } from "./semantic/graph.js";
import { scanRepository, type DiscoverySnapshot } from "./discovery/scanner.js";
import { createAssessment, createMigrationPlan } from "./modernization/service.js";
import { loadCapabilitySkill, loadWorkflowSkill } from "./skills/loader.js";
import { readArtifact } from "./storage/artifacts.js";
import { describeError, RunLogger } from "./observability/run-logger.js";
import {
  approveTask, completeTask, initializeWorkspace, loadWorkspace, markCheckDone,
  startTask, taskIsDone, writeWorkspaceArtifact,
} from "./workspace/store.js";
import type { WorkflowStepDefinition } from "./workspace/types.js";

const APP_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
interface ParsedArgs { positionals: string[]; provider?: string; model?: string; timeoutMs?: number; maxFiles?: number; maxDepth?: number; shardSize?: number; concurrency?: number; force?: boolean; }
function parseArgs(args: string[]): ParsedArgs {
  const parsed: ParsedArgs = { positionals: [] };
  for (let index = 0; index < args.length; index += 1) {
    const current = args[index]!;
    const readValue = (name: string): string => {
      const value = args[index + 1];
      if (!value || value.startsWith("--")) throw new Error("Missing value for " + name);
      index += 1; return value;
    };
    if (current === "--provider") parsed.provider = readValue(current);
    else if (current.startsWith("--provider=")) parsed.provider = current.slice("--provider=".length);
    else if (current === "--model") parsed.model = readValue(current);
    else if (current.startsWith("--model=")) parsed.model = current.slice("--model=".length);
    else if (current === "--timeout-ms") {
      const value = Number(readValue(current));
      if (!Number.isInteger(value)) throw new Error("--timeout-ms must be an integer");
      parsed.timeoutMs = value;
    } else if (current.startsWith("--timeout-ms=")) {
      const value = Number(current.slice("--timeout-ms=".length));
      if (!Number.isInteger(value)) throw new Error("--timeout-ms must be an integer");
      parsed.timeoutMs = value;
    } else if (["--max-files", "--max-depth", "--shard-size", "--concurrency"].includes(current)) {
      const value = Number(readValue(current));
      if (!Number.isInteger(value) || value < 1) throw new Error(current + " must be a positive integer");
      if (current === "--max-files") parsed.maxFiles = value;
      else if (current === "--max-depth") parsed.maxDepth = value;
      else if (current === "--shard-size") parsed.shardSize = value;
      else parsed.concurrency = value;
    } else if (["--max-files", "--max-depth", "--shard-size", "--concurrency"].some((name) => current.startsWith(name + "="))) {
      const [name, raw] = current.split("=", 2);
      const value = Number(raw);
      if (!Number.isInteger(value) || value < 1) throw new Error(name + " must be a positive integer");
      if (name === "--max-files") parsed.maxFiles = value;
      else if (name === "--max-depth") parsed.maxDepth = value;
      else if (name === "--shard-size") parsed.shardSize = value;
      else parsed.concurrency = value;
    } else if (current === "--force") parsed.force = true;
    else if (current === "--help" || current === "-h") parsed.positionals.push("--help");
    else if (current.startsWith("--")) throw new Error("Unknown option: " + current);
    else parsed.positionals.push(current);
  }
  return parsed;
}
function printHelp(): void {
  console.log([
    "legacy-to-new — skill-driven, evidence-first legacy modernization", "",
    "Usage:",
    "  legacy-to-new init [repository-path]",
    "  legacy-to-new discover [repository-path]",
    "  legacy-to-new shard [repository-path] [--max-files 100000] [--max-depth 24] [--shard-size 500] [--concurrency 4] [--force]",
    "  legacy-to-new semantic [repository-path]  # import compiler/LSP/OTel evidence and extract data/job/COBOL candidates",
    "  legacy-to-new assess [repository-path] [--provider copilot|tencent] [--model name]",
    "  legacy-to-new approve preflight|assessment|plan [repository-path]",
    "  legacy-to-new plan [repository-path] [--provider copilot|tencent] [--model name]",
    "Model routes: .legacy-modernization/agent-routing.json; run logs: .legacy-modernization/logs/.",
    "  legacy-to-new status [repository-path]", "",
    "Working folder: <repository>/.legacy-modernization/",
    "Workflow order and required checks are loaded from skills/workflows/legacy-modernization/SKILL.md.",
    "AST parsing and entity graph construction are deterministic local steps; init/discover do not call an LLM.",
    "Human approval is required before planning and future execution. Controlled execution is disabled.",
  ].join("\n"));
}
async function readJsonArtifact<T>(root: string, name: string): Promise<T> {
  const content = await readArtifact(root, name);
  if (!content) throw new Error("Missing .legacy-modernization/" + name + "; run 'legacy-to-new discover " + root + "' first.");
  return JSON.parse(content) as T;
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
      console.log("AST parsed: " + ast.parsedFiles + "/" + ast.analyzedFiles +
        (ast.truncated ? " (AST file limit reached)" : ""));
      break;
    }
    case "entity-graph": {
      const snapshot = await readJsonArtifact<DiscoverySnapshot>(root, "discovery.json");
      const ast = await readJsonArtifact<AstSnapshot>(root, "ast.json");
      const graph = buildEntityGraph(snapshot, ast);
      artifactName = "entities.json";
      await writeWorkspaceArtifact(state, artifactName, JSON.stringify(graph, null, 2) + "\n");
      console.log("Entity graph: " + graph.stats.entities + " entities / " + graph.stats.relations + " relations");
      break;
    }
    default:
      throw new Error("No deterministic handler is registered for capability Skill: " + step.skill);
  }
  const artifactPath = ".legacy-modernization/" + artifactName;
  const checkEvidence = evidenceForStep(step, artifactPath, capability.path);
  for (const check of step.checks) {
    const evidence = checkEvidence.get(check.id);
    if (evidence) await markCheckDone(state, step.id, check.id, evidence);
  }
  await completeTask(state, step.id);
}
function findStep(workflow: Awaited<ReturnType<typeof loadWorkflowSkill>>, skill: string): WorkflowStepDefinition {
  const step = workflow.steps.find((item) => item.skill === skill);
  if (!step) throw new Error("Workflow Skill does not declare required capability: " + skill);
  return step;
}
async function runDiscovery(root: string): Promise<void> {
  const workflow = await loadWorkflowSkill(APP_ROOT);
  const state = await initializeWorkspace(root, workflow);
  const logger = new RunLogger(root, { command: "discover", workflowVersion: workflow.version });
  try {
    await logger.emit("run.started", { command: "discover", workflowVersion: workflow.version });
    const steps = workflow.steps.filter((step) =>
      step.enabled !== false && step.mode === "deterministic" && step.skill !== "workspace-bootstrap");
    console.log("Executing " + steps.length + " deterministic workflow steps defined by " + workflow.name + " v" + workflow.version);
    for (const step of steps) {
      await logger.emit("stage.started", { stage: step.id, skill: step.skill, mode: step.mode });
      await runDeterministicStep(root, state, step);
      await logger.emit("stage.completed", { stage: step.id, skill: step.skill });
    }
    const snapshot = await readJsonArtifact<DiscoverySnapshot>(root, "discovery.json");
    const ast = await readJsonArtifact<AstSnapshot>(root, "ast.json");
    const entities = await readJsonArtifact<EntityGraph>(root, "entities.json");
    console.log("Repository: " + snapshot.root);
    console.log("Files inventoried: " + snapshot.totalFiles + (snapshot.truncated ? " (file limit reached)" : ""));
    console.log("AST declarations: " + ast.files.reduce((sum, file) => sum + file.symbols.length, 0));
    console.log("Unsupported AST extensions: " + (ast.unsupportedExtensions.join(", ") || "none"));
    console.log("Completed deterministic stages. No AI provider was called.");
    console.log("Entity graph: " + entities.stats.entities + " entities / " + entities.stats.relations + " relations");
    await logger.emit("run.completed", { inventoryFiles: snapshot.totalFiles, inventoryTruncated: snapshot.truncated,
      astFiles: ast.analyzedFiles, graph: entities.stats, logPath: ".legacy-modernization/" + logger.path });
    console.log("Run log: " + resolve(root, ".legacy-modernization", logger.path));
  } catch (error) {
    await logger.emit("run.failed", { error: describeError(error) }, "error").catch(() => undefined);
    throw error;
  } finally { await logger.flush(); }
}

async function runShardedDiscovery(root: string, parsed: ParsedArgs): Promise<void> {
  const workflow = await loadWorkflowSkill(APP_ROOT);
  const state = await initializeWorkspace(root, workflow);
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
    await completeTask(state, astStep.id);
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
    await completeTask(state, graphStep.id);
    await logger.emit("stage.completed", { stage: graphStep.id, graph: result.entities.stats });
    await logger.emit("run.completed", {
      inventoryFiles: snapshot.totalFiles, inventoryTruncated: snapshot.truncated,
      shards: result.manifest.shardCount, sourceFiles: result.manifest.sourceFileCount,
      cacheHits: result.cacheHits, rebuiltShards: result.rebuiltShards,
      crossShardDependencies: (result.portfolio.crossShardDependencies as unknown[]).length,
      logPath: ".legacy-modernization/" + logger.path,
    });
    console.log("Inventory: " + snapshot.totalFiles + " files" + (snapshot.truncated ? " (truncated)" : ""));
    console.log("Shards: " + result.manifest.shardCount + " | source files: " + result.manifest.sourceFileCount);
    console.log("AST: " + result.ast.parsedFiles + "/" + result.ast.analyzedFiles + " parsed");
    console.log("Incremental reuse: " + result.cacheHits + " cached | " + result.rebuiltShards + " rebuilt");
    console.log("Graph: " + result.entities.stats.entities + " entities / " + result.entities.stats.relations + " relations");
    console.log("Cross-shard imports: " + (result.portfolio.crossShardDependencies as unknown[]).length);
    console.log("Manifest: " + resolve(root, ".legacy-modernization/shards/manifest.json"));
    console.log("Portfolio: " + resolve(root, ".legacy-modernization/shards/portfolio.json"));
    console.log("Run log: " + resolve(root, ".legacy-modernization", logger.path));
  } catch (error) {
    await logger.emit("run.failed", { error: describeError(error) }, "error").catch(() => undefined);
    throw error;
  } finally { await logger.flush(); }
}
async function runSemantic(root: string): Promise<void> {
  const workflow = await loadWorkflowSkill(APP_ROOT);
  const state = await loadWorkspace(root);
  const snapshot = await readJsonArtifact<DiscoverySnapshot>(root, "discovery.json");
  const ast = await readJsonArtifact<AstSnapshot>(root, "ast.json");
  const logger = new RunLogger(root, { command: "semantic", workflowVersion: workflow.version });
  try {
    await logger.emit("run.started", {
      command: "semantic", workflowVersion: workflow.version,
      inventoryFiles: snapshot.totalFiles, inventoryTruncated: snapshot.truncated,
      astFiles: ast.analyzedFiles,
    });
    await logger.emit("stage.started", { stage: "semantic-evidence" });
    const graph = await buildSemanticGraph(root, snapshot, ast);
    const output = JSON.stringify(graph, null, 2) + "\n";
    const artifact = ".legacy-modernization/semantic-graph.json";
    await writeWorkspaceArtifact(state, "semantic-graph.json", output);
    await logger.emit("artifact.written", {
      artifact, nodes: graph.stats.nodes, edges: graph.stats.edges,
      cobolFindings: graph.cobolFindings.length,
      unresolved: graph.unresolved.length,
      evidence: graph.coverage.evidenceCounts,
    });
    await logger.emit("stage.completed", { stage: "semantic-evidence", artifact });
    await logger.emit("run.completed", { artifact, logPath: ".legacy-modernization/" + logger.path });
    console.log("Semantic graph: " + graph.stats.nodes + " nodes / " + graph.stats.edges + " edges");
    console.log("Compiler/LSP edges: " + graph.coverage.compilerLspEdges);
    console.log("Runtime spans: " + graph.coverage.runtimeSpans);
    console.log("COBOL business-rule candidates: " + graph.cobolFindings.length);
    console.log("Unresolved evidence items: " + graph.unresolved.length);
    console.log("Artifact: " + resolve(root, ".legacy-modernization/semantic-graph.json"));
    console.log("Run log: " + resolve(root, ".legacy-modernization", logger.path));
  } catch (error) {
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
  await startTask(state, step.id);
  const snapshot = await readJsonArtifact<DiscoverySnapshot>(root, "discovery.json");
  const ast = await readJsonArtifact<AstSnapshot>(root, "ast.json");
  const entities = await readJsonArtifact<EntityGraph>(root, "entities.json");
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
  try {
    await logger.emit("run.started", { command: "assess", skill: step.skill,
      provider: synthesis.selection.provider, model: synthesis.selection.model,
      modelProfile: synthesis.selection.profile, inventoryFiles: snapshot.totalFiles,
      inventoryTruncated: snapshot.truncated, astFiles: ast.analyzedFiles, graph: entities.stats });
    await logger.emit("stage.started", { stage: step.id, skill: step.skill,
      specialistCount: 4, maxParallelAgents: routing.maxParallelAgents });
    console.log("Generating assessment with " + synthesis.selection.provider + "/" +
      synthesis.selection.model + " using isolated specialist sub-agents...");
    const result = await createAssessment(root, snapshot, ast, entities, workflow.body, assessmentSkill.body,
      synthesis.provider, stageConfig, {
        resolveAgent, logger, maxParallelAgents: routing.maxParallelAgents,
        maxSummaryChars: routing.maxSummaryChars,
        ...(semanticGraph ? { semanticGraph } : {}),
      });
    const artifact = ".legacy-modernization/ASSESSMENT.md";
    await writeWorkspaceArtifact(state, "ASSESSMENT.md", result);
    for (const check of step.checks) await markCheckDone(state, step.id, check.id, [artifact, assessmentSkill.path]);
    await completeTask(state, step.id);
    await logger.emit("artifact.written", { artifact, sha256: createHash("sha256").update(result).digest("hex"),
      bytes: Buffer.byteLength(result, "utf8") });
    await logger.emit("stage.completed", { stage: step.id, artifact });
    await logger.emit("run.completed", { artifact, logPath: ".legacy-modernization/" + logger.path });
    console.log("Assessment generated. Review it, then run 'legacy-to-new approve assessment " + root + "'.");
    console.log("Run log: " + resolve(root, ".legacy-modernization", logger.path));
  } catch (error) {
    await logger.emit("run.failed", { error: describeError(error) }, "error").catch(() => undefined);
    throw error;
  } finally { await logger.flush(); }
}
async function recordApproval(root: string, target: string): Promise<void> {
  const taskId = target === "preflight" ? "preflight-review"
    : target === "assessment" ? "assessment-review"
    : target === "plan" ? "migration-plan-review" : undefined;
  if (!taskId) throw new Error("Approval target must be 'preflight', 'assessment', or 'plan'");
  const workflow = await loadWorkflowSkill(APP_ROOT);
  const logger = new RunLogger(root, { command: "approve", workflowVersion: workflow.version });
  try {
    await logger.emit("run.started", { command: "approve", target, workflowVersion: workflow.version });
    const state = await loadWorkspace(root);
    const artifactName = target === "preflight" ? "PREFLIGHT.md"
      : target === "assessment" ? "ASSESSMENT.md" : "MODERNIZATION_BRIEF.md";
    const artifact = await readArtifact(root, artifactName);
    if (!artifact) throw new Error("Cannot approve; .legacy-modernization/" + artifactName + " does not exist.");
    if (target === "preflight") {
      const unanswered = artifact.split("\n").filter((line) =>
        /^\s*-\s*\*\*[^*]+\*\*:\s*UNANSWERED\s*$/.test(line));
      if (unanswered.length) {
        throw new Error("Cannot approve PREFLIGHT.md; complete all unanswered fields first (" +
          unanswered.length + " remaining).");
      }
    }
    await logger.emit("approval.review.started", { target, taskId, artifact: ".legacy-modernization/" + artifactName });
    const skill = await loadCapabilitySkill(APP_ROOT, "human-review");
    const evidence = ".legacy-modernization/" + artifactName + " manually reviewed using " + skill.name;
    await approveTask(state, taskId, evidence);
    await logger.emit("approval.recorded", { target, taskId, artifact: ".legacy-modernization/" + artifactName,
      evidence, actor: "not-provided-by-cli" });
    await logger.emit("run.completed", { target, taskId });
    console.log("Human approval checkpoint recorded for " + artifactName + ".");
    console.log("Run log: " + resolve(root, ".legacy-modernization", logger.path));
  } catch (error) {
    await logger.emit("run.failed", { target, taskId, error: describeError(error) }, "error").catch(() => undefined);
    throw error;
  } finally { await logger.flush(); }
}

async function runPlan(root: string, providerName?: string, model?: string, timeoutMs?: number): Promise<void> {
  const workflow = await loadWorkflowSkill(APP_ROOT);
  const step = findStep(workflow, "migration-planning");
  const state = await loadWorkspace(root);
  await startTask(state, step.id);
  const snapshot = await readJsonArtifact<DiscoverySnapshot>(root, "discovery.json");
  const ast = await readJsonArtifact<AstSnapshot>(root, "ast.json");
  const entities = await readJsonArtifact<EntityGraph>(root, "entities.json");
  const semanticText = await readArtifact(root, "semantic-graph.json");
  const semanticGraph = semanticText ? JSON.parse(semanticText) as SemanticGraph : undefined;
  const assessment = await readArtifact(root, "ASSESSMENT.md");
  if (!assessment) throw new Error("Assessment artifact is missing.");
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
  try {
    await logger.emit("run.started", { command: "plan", skill: step.skill,
      provider: synthesis.selection.provider, model: synthesis.selection.model,
      modelProfile: synthesis.selection.profile, inventoryFiles: snapshot.totalFiles,
      inventoryTruncated: snapshot.truncated, astFiles: ast.analyzedFiles, graph: entities.stats });
    await logger.emit("stage.started", { stage: step.id, skill: step.skill,
      specialistCount: 3, maxParallelAgents: routing.maxParallelAgents });
    console.log("Generating migration plan with " + synthesis.selection.provider + "/" +
      synthesis.selection.model + " using isolated specialist sub-agents...");
    const result = await createMigrationPlan(root, snapshot, ast, entities, assessment,
      workflow.body, planningSkill.body, synthesis.provider, stageConfig, {
        resolveAgent, logger, maxParallelAgents: routing.maxParallelAgents,
        maxSummaryChars: routing.maxSummaryChars,
        ...(semanticGraph ? { semanticGraph } : {}),
      });
    const artifact = ".legacy-modernization/MODERNIZATION_BRIEF.md";
    await writeWorkspaceArtifact(state, "MODERNIZATION_BRIEF.md", result);
    for (const check of step.checks) await markCheckDone(state, step.id, check.id, [artifact, planningSkill.path]);
    await completeTask(state, step.id);
    await logger.emit("artifact.written", { artifact, sha256: createHash("sha256").update(result).digest("hex"),
      bytes: Buffer.byteLength(result, "utf8") });
    await logger.emit("stage.completed", { stage: step.id, artifact });
    await logger.emit("run.completed", { artifact, logPath: ".legacy-modernization/" + logger.path });
    console.log("Migration plan generated. Review it, then run 'legacy-to-new approve plan " + root + "'.");
    console.log("Run log: " + resolve(root, ".legacy-modernization", logger.path));
  } catch (error) {
    await logger.emit("run.failed", { error: describeError(error) }, "error").catch(() => undefined);
    throw error;
  } finally { await logger.flush(); }
}
async function printStatus(root: string): Promise<void> {
  const state = await loadWorkspace(root);
  console.log("Working folder: " + resolve(root, ".legacy-modernization"));
  console.log("Current stage: " + state.context.currentStage);
  console.log("Status: " + state.context.status);
  for (const task of state.tasks.tasks) {
    const marker = task.status === "done" ? "[x]" : task.status === "in_progress" ? "[~]" : task.status === "blocked" ? "[-]" : "[ ]";
    console.log(marker + " " + task.id + " — " + task.title);
    for (const check of task.checks) console.log("    " + (check.status === "done" ? "[x] " : "[ ] ") +
      check.id + (check.evidence.length ? " — " + check.evidence.join(", ") : ""));
  }
}
async function main(): Promise<void> {
  const command = process.argv[2] ?? "help";
  const parsed = parseArgs(process.argv.slice(3));
  if (command === "help" || command === "--help" || command === "-h" || parsed.positionals.includes("--help")) {
    printHelp(); return;
  }
  if (!["init", "discover", "shard", "semantic", "assess", "approve", "plan", "status"].includes(command)) throw new Error("Unknown command: " + command);
  if (command === "approve") {
    const target = parsed.positionals[0], root = resolve(parsed.positionals[1] ?? process.cwd());
    if (!target) throw new Error("Usage: legacy-to-new approve preflight|assessment|plan [repository-path]");
    await recordApproval(root, target); return;
  }
  const root = resolve(parsed.positionals[0] ?? process.cwd());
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
      console.log("Working folder initialized: " + resolve(root, ".legacy-modernization"));
      console.log("Control Skill: " + workflow.name + "; bootstrap capability: " + bootstrapSkill.name);
      console.log("Task states: " + state.tasks.tasks.length);
      console.log("Run log: " + resolve(root, ".legacy-modernization", logger.path));
    } catch (error) {
      await logger.emit("run.failed", { error: describeError(error) }, "error").catch(() => undefined);
      throw error;
    } finally { await logger.flush(); }
  } else if (command === "discover") await runDiscovery(root);
  else if (command === "shard") await runShardedDiscovery(root, parsed);
  else if (command === "semantic") await runSemantic(root);
  else if (command === "assess") await runAssessment(root, parsed.provider, parsed.model, parsed.timeoutMs);
  else if (command === "plan") await runPlan(root, parsed.provider, parsed.model, parsed.timeoutMs);
  else await printStatus(root);
}
main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
