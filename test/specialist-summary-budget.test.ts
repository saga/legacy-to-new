import assert from "node:assert/strict";
import test from "node:test";
import { boundedStructuredSummary } from "../src/modernization/service.js";

test("结构化 Specialist memo 在字符预算内按完整 JSON 结构裁剪并报告省略数量", () => {
  const memo = {
    summary: "总体分析结论。" + "需要进一步核验的内容。".repeat(800),
    findings: Array.from({ length: 24 }, (_item, index) => ({
      title: "Finding " + index,
      description: "具体发现和影响。" + "业务证据描述。".repeat(80),
      confidence: "medium",
      evidence: Array.from({ length: 8 }, (_evidence, evidenceIndex) => ({
        path: "src/module-" + index + ".cbl",
        startLine: evidenceIndex + 1,
        endLine: evidenceIndex + 2,
        detail: "源码证据。" + "字段与调用关系。".repeat(40),
      })),
    })),
    risks: [],
    unknowns: Array.from({ length: 20 }, (_item, index) => "Unknown " + index + "；需要额外证据。"),
    followUpEvidence: Array.from({ length: 20 }, (_item, index) => "Follow-up " + index),
  };
  const result = boundedStructuredSummary(JSON.stringify(memo, null, 2), 1_200);
  assert.equal(result.truncated, true);
  assert.ok(result.text.length <= 1_200);
  const parsed = JSON.parse(result.text) as {
    summary: string;
    _summaryBudget: {
      truncated: boolean;
      omittedItemsByField: Record<string, number>;
      omittedStringCharsByField: Record<string, number>;
    };
  };
  assert.equal(parsed._summaryBudget.truncated, true);
  assert.ok(Object.keys(parsed._summaryBudget.omittedItemsByField).length > 0 ||
    Object.keys(parsed._summaryBudget.omittedStringCharsByField).length > 0);
  assert.ok(parsed.summary.length > 0);
});

test("未超出预算的结构化输出不改写、不添加省略标记", () => {
  const value = JSON.stringify({ summary: "短摘要", findings: [], risks: [], unknowns: [], followUpEvidence: [] });
  const result = boundedStructuredSummary(value, 1_200);
  assert.equal(result.truncated, false);
  assert.deepEqual(JSON.parse(result.text), JSON.parse(value));
});
