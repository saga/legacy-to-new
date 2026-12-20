import assert from "node:assert/strict";
import { resolve } from "node:path";
import test from "node:test";
import { loadCapabilitySkill, loadWorkflowSkill } from "../../src/skills/loader.js";

test("workflow Skill defines deterministic and LLM steps with explicit gates", async () => {
  const workflow = await loadWorkflowSkill(resolve("."));
  assert.equal(workflow.kind, "workflow");
  assert.ok(workflow.steps.findIndex((step) => step.id === "static-ast-analysis") <
    workflow.steps.findIndex((step) => step.id === "assessment"));
  assert.ok(workflow.steps.findIndex((step) => step.id === "preflight-review") <
    workflow.steps.findIndex((step) => step.id === "assessment"));
  assert.equal(workflow.steps.find((step) => step.id === "preflight-review")?.mode, "human");
  assert.equal(workflow.steps.find((step) => step.id === "static-ast-analysis")?.mode, "deterministic");
  assert.equal(workflow.steps.find((step) => step.id === "assessment")?.mode, "llm");
  assert.equal(workflow.steps.find((step) => step.id === "business-reverse-engineering")?.enabled !== false, true);
  assert.equal(workflow.steps.find((step) => step.id === "business-reverse-engineering-review")?.enabled !== false, true);
  assert.deepEqual(workflow.steps.find((step) => step.id === "assessment")?.dependsOn, ["business-reverse-engineering-review"]);
  assert.equal(workflow.steps.find((step) => step.id === "controlled-execution")?.enabled, false);
  assert.equal(workflow.steps.find((step) => step.id === "independent-verification")?.enabled, false);
  assert.equal(workflow.version, 6);
});

test("capability Skills are discoverable and typed", async () => {
  const skill = await loadCapabilitySkill(resolve("."), "modernization-assessment");
  assert.equal(skill.kind, "capability");
  assert.match(skill.body, /AST/);
});
