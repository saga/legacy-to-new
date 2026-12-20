import assert from "node:assert/strict";
import test from "node:test";
import { boundedStructuredSummary } from "../../src/modernization/service.js";

test("未超出预算的结构化输出不改写、不添加省略标记", () => {
  const value = JSON.stringify({ summary: "短摘要", findings: [], risks: [], unknowns: [], followUpEvidence: [] });
  const result = boundedStructuredSummary(value, 1_200);
  assert.equal(result.truncated, false);
  assert.deepEqual(JSON.parse(result.text), JSON.parse(value));
});
