import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import { loadWorkflowSkill } from "../src/skills/loader.js";
import { approveTask, completeTask, initializeWorkspace, loadWorkspace, markCheckDone, startTask, taskIsDone } from "../src/workspace/store.js";
import { readArtifact } from "../src/storage/artifacts.js";

test("working folder has context, dependency-aware tasks, and an entity graph", async () => {
  const root = await mkdtemp(join(tmpdir(), "legacy-workspace-"));
  try {
    const workflow = await loadWorkflowSkill(resolve("."));
    const state = await initializeWorkspace(root, workflow);
    assert.equal(state.context.workflow.skill, "legacy-modernization");
    assert.equal(state.context.schemaVersion, 2);
    assert.equal(state.context.preflight.status, "pending");
    assert.equal(taskIsDone(state, "workspace-init"), true);
    assert.ok(await readArtifact(root, "context.json"));
    assert.ok(await readArtifact(root, "tasks.json"));
    assert.ok(await readArtifact(root, "INTENT.md"));
    assert.ok(await readArtifact(root, "PREFLIGHT.md"));
    assert.ok(await readArtifact(root, "BASELINE.md"));
    const routing = JSON.parse((await readArtifact(root, "agent-routing.json"))!);
    assert.equal(routing.defaultProfile, "balanced");
    assert.equal(routing.agents["assessment.synthesis"], "strong");
    const emptyGraph = JSON.parse((await readArtifact(root, "entities.json"))!);
    assert.deepEqual(emptyGraph.entities, []);
    assert.deepEqual(emptyGraph.relations, []);
    assert.ok(await readArtifact(root, "context.json"));

    await assert.rejects(startTask(state, "static-ast-analysis"), /blocked by: repository-discovery/);
    await startTask(state, "repository-discovery");
    await markCheckDone(state, "repository-discovery", "discovery-written", [".legacy-modernization/discovery.json"]);
    await completeTask(state, "repository-discovery");
    assert.equal(taskIsDone(state, "repository-discovery"), true);

    await startTask(state, "static-ast-analysis");
    await markCheckDone(state, "static-ast-analysis", "ast-written", [".legacy-modernization/ast.json"]);
    await assert.rejects(completeTask(state, "static-ast-analysis"), /parser-coverage-recorded/);
    await markCheckDone(state, "static-ast-analysis", "parser-coverage-recorded", [".legacy-modernization/ast.json"]);
    await completeTask(state, "static-ast-analysis");
    assert.equal(taskIsDone(await loadWorkspace(root), "static-ast-analysis"), true);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("human approval is a separate required task and disabled execution stays blocked", async () => {
  const root = await mkdtemp(join(tmpdir(), "legacy-workspace-review-"));
  try {
    const workflow = await loadWorkflowSkill(resolve("."));
    const state = await initializeWorkspace(root, workflow);
    const repository = async (): Promise<void> => {
      await startTask(state, "repository-discovery");
      await markCheckDone(state, "repository-discovery", "discovery-written", ["discovery.json"]);
      await completeTask(state, "repository-discovery");
    };
    await repository();
    await startTask(state, "static-ast-analysis");
    await markCheckDone(state, "static-ast-analysis", "ast-written", ["ast.json"]);
    await markCheckDone(state, "static-ast-analysis", "parser-coverage-recorded", ["ast.json"]);
    await completeTask(state, "static-ast-analysis");
    await startTask(state, "entity-graph");
    await markCheckDone(state, "entity-graph", "entities-written", ["entities.json"]);
    await completeTask(state, "entity-graph");
    await assert.rejects(startTask(state, "assessment"), /blocked by: preflight-review/);
    await approveTask(state, "preflight-review", "PREFLIGHT.md manually completed and approved");
    assert.equal((await loadWorkspace(root)).context.preflight.status, "approved");
    await startTask(state, "assessment");
    await markCheckDone(state, "assessment", "assessment-written", [".legacy-modernization/ASSESSMENT.md"]);
    await completeTask(state, "assessment");
    await assert.rejects(startTask(state, "migration-planning"), /blocked by: assessment-review/);
    await approveTask(state, "assessment-review", "ASSESSMENT.md manually reviewed");
    await startTask(state, "migration-planning");
    const execution = state.tasks.tasks.find((task) => task.id === "controlled-execution");
    assert.equal(execution?.enabled, false);
    assert.equal(execution?.status, "blocked");
    await assert.rejects(startTask(state, "controlled-execution"), /disabled/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
