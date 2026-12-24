import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import { loadWorkflowSkill } from "../../src/skills/loader.js";
import { approveTask, completeTask, initializeWorkspace, invalidateTasksFrom, loadWorkspace, markCheckDone, migrateWorkspace, resetInProgressTasks, startTask, taskIsDone, writeWorkspaceArtifact } from "../../src/workspace/store.js";
import { readArtifact, writeArtifact, removeArtifact } from "../../src/storage/artifacts.js";

test("部分完成的上游任务允许继续分析，但不会被标记为完全完成", async () => {
  const root = await mkdtemp(join(tmpdir(), "legacy-workspace-partial-"));
  try {
    const workflow = await loadWorkflowSkill(resolve("."));
    const state = await initializeWorkspace(root, workflow);
    await startTask(state, "repository-discovery");
    await markCheckDone(state, "repository-discovery", "discovery-written", ["discovery.json"]);
    await completeTask(state, "repository-discovery");
    await startTask(state, "static-ast-analysis");
    await markCheckDone(state, "static-ast-analysis", "ast-written", ["ast.json"]);
    await markCheckDone(state, "static-ast-analysis", "parser-coverage-recorded", ["ast.json"]);
    await completeTask(state, "static-ast-analysis", { status: "partial", note: "仍有主机源码未解析。" });
    assert.equal(state.tasks.tasks.find((task) => task.id === "static-ast-analysis")?.status, "partial");
    assert.equal(taskIsDone(state, "static-ast-analysis"), false);
    await startTask(state, "entity-graph");
    assert.ok(state.tasks.tasks.find((task) => task.id === "entity-graph")?.notes.some((note) => note.includes("上游任务存在未覆盖内容")));
    await markCheckDone(state, "entity-graph", "code-evidence-graph-written", ["code-evidence-graph.json"]);
    await completeTask(state, "entity-graph", { status: "partial", note: "继承 AST 覆盖限制。" });
    assert.equal(state.tasks.tasks.find((task) => task.id === "entity-graph")?.status, "partial");
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("失败任务可以从 in_progress 恢复并重试", async () => {
  const root = await mkdtemp(join(tmpdir(), "legacy-workspace-retry-"));
  try {
    const workflow = await loadWorkflowSkill(resolve("."));
    const state = await initializeWorkspace(root, workflow);
    await startTask(state, "repository-discovery");
    assert.equal(state.tasks.tasks.find((task) => task.id === "repository-discovery")?.status, "in_progress");

    await resetInProgressTasks(state, "测试模拟任务异常中断");
    const refreshed = await loadWorkspace(root);
    assert.equal(refreshed.tasks.tasks.find((task) => task.id === "repository-discovery")?.status, "pending");
    await startTask(refreshed, "repository-discovery");
    assert.equal(refreshed.tasks.tasks.find((task) => task.id === "repository-discovery")?.status, "in_progress");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("v2 工作区必须显式迁移，旧评估和计划审批失效", async () => {
  const root = await mkdtemp(join(tmpdir(), "legacy-workspace-migrate-"));
  try {
    const workflow = await loadWorkflowSkill(resolve("."));
    const state = await initializeWorkspace(root, workflow);
    await removeArtifact(root, "workspace-state.json"); // 模拟旧版仅有 context/tasks 两个镜像文件
    const context = JSON.parse((await readArtifact(root, "context.json"))!) as Record<string, unknown>;
    (context.workflow as Record<string, unknown>).version = 2;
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
    await writeArtifact(root, "tasks.json", JSON.stringify(taskDoc, null, 2) + "\n");
    await writeArtifact(root, "ASSESSMENT.md", "# 老评估\n");
    await writeArtifact(root, "MODERNIZATION_BRIEF.md", "# 老计划\n");

    const migrated = await migrateWorkspace(root, workflow);
    assert.equal(migrated.context.workflow.version, 7);
    assert.equal(await readArtifact(root, "entities.json"), undefined);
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
