import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import { loadWorkflowSkill } from "../src/skills/loader.js";
import { approveTask, completeTask, initializeWorkspace, invalidateTasksFrom, loadWorkspace, markCheckDone, migrateWorkspace, resetInProgressTasks, startTask, taskIsDone, writeWorkspaceArtifact } from "../src/workspace/store.js";
import { readArtifact, writeArtifact, removeArtifact } from "../src/storage/artifacts.js";

test("working folder initializes without a persisted EntityGraph", async () => {
  const root = await mkdtemp(join(tmpdir(), "legacy-workspace-"));
  try {
    const workflow = await loadWorkflowSkill(resolve("."));
    const state = await initializeWorkspace(root, workflow);
    assert.equal(state.context.workflow.skill, "legacy-modernization");
    assert.equal(state.context.schemaVersion, 2);
    assert.equal(state.context.preflight.status, "pending");
    assert.equal(taskIsDone(state, "workspace-init"), true);
    assert.ok(await readArtifact(root, "context.json"));
    assert.ok(await readArtifact(root, "workspace-state.json"));
    assert.ok(await readArtifact(root, "tasks.json"));
    assert.ok(await readArtifact(root, "INTENT.md"));
    assert.ok(await readArtifact(root, "PREFLIGHT.md"));
    assert.ok(await readArtifact(root, "BASELINE.md"));
    assert.equal(await readFile(join(root, ".legacy-modernization", ".gitignore"), "utf8"), "*\n");
    const routing = JSON.parse((await readArtifact(root, "agent-routing.json"))!);
    assert.equal(routing.defaultProfile, "balanced");
    assert.equal(routing.agents["assessment.synthesis"], "strong");
    assert.equal(await readArtifact(root, "entities.json"), undefined);
    assert.equal(await readArtifact(root, "code-evidence-graph.json"), undefined);
    assert.equal(state.tasks.tasks.find((task) => task.id === "workspace-init")?.checks.some((check) => check.id === "entities-created"), false);
    assert.ok(await readArtifact(root, "context.json"));

    await assert.rejects(startTask(state, "static-ast-analysis"), /尚未满足依赖：repository-discovery/);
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
    await markCheckDone(state, "entity-graph", "code-evidence-graph-written", ["code-evidence-graph.json"]);
    await completeTask(state, "entity-graph");
    await assert.rejects(startTask(state, "business-reverse-engineering"), /尚未满足依赖：preflight-review/);
    await approveTask(state, "preflight-review", "PREFLIGHT.md manually completed and approved");
    assert.equal((await loadWorkspace(root)).context.preflight.status, "approved");

    await startTask(state, "business-reverse-engineering");
    for (const checkId of [
      "business-context-written", "business-logic-written", "business-traceability-written",
      "business-scenarios-written", "business-gaps-written", "risk-register-written",
      "uncertainty-register-written", "preservation-exceptions-register-written", "advisor-review-recorded",
    ]) {
      await markCheckDone(state, "business-reverse-engineering", checkId, [".legacy-modernization/" + checkId]);
    }
    await completeTask(state, "business-reverse-engineering");
    await assert.rejects(startTask(state, "assessment"), /尚未满足依赖：business-reverse-engineering-review/);
    await approveTask(state, "business-reverse-engineering-review", "五项业务 artifacts 已审阅，AS-IS 行为保真基线完整性通过审核");
    await startTask(state, "assessment");
    await markCheckDone(state, "assessment", "assessment-written", [".legacy-modernization/ASSESSMENT.md"]);
    await markCheckDone(state, "assessment", "advisor-review-recorded", [".legacy-modernization/advisor-reviews/assessment.json"]);
    await completeTask(state, "assessment");
    await assert.rejects(startTask(state, "migration-planning"), /尚未满足依赖：assessment-review/);
    await approveTask(state, "assessment-review", "ASSESSMENT.md manually reviewed");
    await startTask(state, "migration-planning");
    const execution = state.tasks.tasks.find((task) => task.id === "controlled-execution");
    assert.equal(execution?.enabled, false);
    assert.equal(execution?.status, "blocked");
    await assert.rejects(startTask(state, "controlled-execution"), /该任务尚未启用/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("重新分析会撤销所有下游审批并删除旧产物", async () => {
  const root = await mkdtemp(join(tmpdir(), "legacy-workspace-invalidation-"));
  try {
    const workflow = await loadWorkflowSkill(resolve("."));
    const state = await initializeWorkspace(root, workflow);

    await startTask(state, "repository-discovery");
    await markCheckDone(state, "repository-discovery", "discovery-written", ["discovery.json"]);
    await completeTask(state, "repository-discovery");

    await startTask(state, "static-ast-analysis");
    await markCheckDone(state, "static-ast-analysis", "ast-written", ["ast.json"]);
    await markCheckDone(state, "static-ast-analysis", "parser-coverage-recorded", ["ast.json"]);
    await completeTask(state, "static-ast-analysis");

    await startTask(state, "entity-graph");
    await markCheckDone(state, "entity-graph", "code-evidence-graph-written", ["code-evidence-graph.json"]);
    await completeTask(state, "entity-graph");

    await writeWorkspaceArtifact(state, "ASSESSMENT.md", "# 旧评估\n");
    await writeWorkspaceArtifact(state, "MODERNIZATION_BRIEF.md", "# 旧计划\n");
    await writeWorkspaceArtifact(state, "semantic-graph.json", "{}\n");

    await approveTask(state, "preflight-review", "已完成人工预检");
    await startTask(state, "business-reverse-engineering");
    for (const checkId of [
      "business-context-written", "business-logic-written", "business-traceability-written",
      "business-scenarios-written", "business-gaps-written", "risk-register-written",
      "uncertainty-register-written", "preservation-exceptions-register-written", "advisor-review-recorded",
    ]) {
      await markCheckDone(state, "business-reverse-engineering", checkId, [checkId]);
    }
    await completeTask(state, "business-reverse-engineering");
    await approveTask(state, "business-reverse-engineering-review", "已审核 AS-IS 业务行为和覆盖范围");
    await startTask(state, "assessment");
    await markCheckDone(state, "assessment", "assessment-written", ["ASSESSMENT.md"]);
    await markCheckDone(state, "assessment", "advisor-review-recorded", ["advisor-reviews/assessment.json"]);
    await completeTask(state, "assessment");
    await approveTask(state, "assessment-review", "已审阅评估");
    await startTask(state, "migration-planning");
    await markCheckDone(state, "migration-planning", "plan-written", ["MODERNIZATION_BRIEF.md"]);
    await markCheckDone(state, "migration-planning", "advisor-review-recorded", ["advisor-reviews/plan.json"]);
    await completeTask(state, "migration-planning");
    await approveTask(state, "migration-plan-review", "已批准计划");

    await invalidateTasksFrom(state, "preflight-review", "源码重新扫描，旧审批失效。",
      ["semantic-graph.json", "ASSESSMENT.md", "MODERNIZATION_BRIEF.md"]);

    const refreshed = await loadWorkspace(root);
    assert.equal(refreshed.context.preflight.status, "pending");
    for (const taskId of ["preflight-review", "assessment", "assessment-review",
      "migration-planning", "migration-plan-review"]) {
      assert.equal(taskIsDone(refreshed, taskId), false, taskId);
      assert.equal(refreshed.tasks.tasks.find((task) => task.id === taskId)?.status, "pending");
    }
    assert.equal(await readArtifact(root, "semantic-graph.json"), undefined);
    assert.equal(await readArtifact(root, "ASSESSMENT.md"), undefined);
    assert.equal(await readArtifact(root, "MODERNIZATION_BRIEF.md"), undefined);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("v6 工作区迁移到 v7 时删除旧图并重置图阶段和下游审批", async () => {
  const root = await mkdtemp(join(tmpdir(), "legacy-workspace-migrate-"));
  try {
    const workflow = await loadWorkflowSkill(resolve("."));
    const state = await initializeWorkspace(root, workflow);
    await removeArtifact(root, "workspace-state.json"); // 模拟旧版仅有 context/tasks 两个镜像文件
    const context = JSON.parse((await readArtifact(root, "context.json"))!) as Record<string, unknown>;
    (context.workflow as Record<string, unknown>).version = 2;
    (context.artifacts as Record<string, string>).entities = "entities.json";
    await writeArtifact(root, "context.json", JSON.stringify(context, null, 2) + "\n");

    const taskDoc = JSON.parse((await readArtifact(root, "tasks.json"))!) as {
      tasks: Array<Record<string, unknown>>;
      [key: string]: unknown;
    };
    taskDoc.tasks = taskDoc.tasks.filter((task) =>
      task.id !== "business-reverse-engineering" && task.id !== "business-reverse-engineering-review");
    const assessment = taskDoc.tasks.find((task) => task.id === "assessment")!;
    assessment.dependsOn = ["preflight-review"];
    for (const id of ["assessment", "assessment-review", "migration-planning", "migration-plan-review"]) {
      const task = taskDoc.tasks.find((item) => item.id === id)!;
      task.status = "done";
    }
    const oldGraphTask = taskDoc.tasks.find((task) => task.id === "entity-graph")!;
    oldGraphTask.status = "done";
    oldGraphTask.checks = [{
      id: "entities-written", description: "旧版根级实体图已写入", required: true,
      status: "done", evidence: [".legacy-modernization/entities.json"],
    }];
    await writeArtifact(root, "tasks.json", JSON.stringify(taskDoc, null, 2) + "\n");
    await writeArtifact(root, "entities.json", JSON.stringify({ schemaVersion: 1, entities: [], relations: [] }) + "\n");
    await writeArtifact(root, "semantic-graph.json", "{}\n");
    await writeArtifact(root, "BUSINESS_CONTEXT.md", "# 旧业务理解\n");
    await writeArtifact(root, "ASSESSMENT.md", "# 老评估\n");
    await writeArtifact(root, "MODERNIZATION_BRIEF.md", "# 老计划\n");

    const migrated = await migrateWorkspace(root, workflow);
    assert.equal(migrated.context.workflow.version, 7);
    assert.equal("entities" in migrated.context.artifacts, false);
    assert.equal(await readArtifact(root, "entities.json"), undefined);
    assert.equal(await readArtifact(root, "semantic-graph.json"), undefined);
    assert.equal(await readArtifact(root, "BUSINESS_CONTEXT.md"), undefined);
    assert.equal(migrated.context.preflight.status, "pending");
    assert.equal(migrated.tasks.tasks.find((task) => task.id === "business-reverse-engineering")?.status, "pending");
    const graphTask = migrated.tasks.tasks.find((task) => task.id === "entity-graph");
    assert.equal(graphTask?.status, "pending");
    assert.equal(graphTask?.checks.some((check) => check.id === "entities-written"), false);
    assert.equal(migrated.tasks.tasks.find((task) => task.id === "business-reverse-engineering")?.enabled, true);
    assert.equal(migrated.tasks.tasks.find((task) => task.id === "business-reverse-engineering-review")?.status, "pending");
    for (const id of ["assessment", "assessment-review", "migration-planning", "migration-plan-review"]) {
      assert.equal(migrated.tasks.tasks.find((task) => task.id === id)?.status, "pending");
    }
    assert.equal(await readArtifact(root, "ASSESSMENT.md"), undefined);
    assert.equal(await readArtifact(root, "MODERNIZATION_BRIEF.md"), undefined);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("stale workspace snapshots cannot claim or submit another executor's task", async () => {
  const root = await mkdtemp(join(tmpdir(), "legacy-workspace-lease-"));
  try {
    const workflow = await loadWorkflowSkill(resolve("."));
    const ownerState = await initializeWorkspace(root, workflow);
    const staleState = await loadWorkspace(root);
    await startTask(ownerState, "repository-discovery");
    await assert.rejects(startTask(staleState, "repository-discovery"), /另一执行器持有|工作区已有阶段正在执行/);
    await assert.rejects(
      markCheckDone(staleState, "repository-discovery", "discovery-written", ["stale-discovery.json"]),
      /不拥有任务租约|租约已失效/,
    );
    const persisted = await loadWorkspace(root);
    assert.equal(persisted.tasks.tasks.find((task) => task.id === "repository-discovery")?.status, "in_progress");
    assert.ok(persisted.tasks.tasks.find((task) => task.id === "repository-discovery")?.lease);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
