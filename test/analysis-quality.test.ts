import assert from "node:assert/strict";
import test from "node:test";
import { evaluateRelationQuality } from "../src/evaluation/quality-metrics.js";

test("关系质量度量使用去重三元组计算 precision、recall 和 F1", () => {
  const result = evaluateRelationQuality([
    { source: "dispatch", target: "persist", type: "calls" },
    { source: "bind", target: "onSaved", type: "invokes" },
  ], [
    { source: "dispatch", target: "persist", type: "calls" },
    { source: "bind", target: "onSaved", type: "invokes" },
    { source: "bind", target: "missing", type: "invokes" },
    { source: "dispatch", target: "persist", type: "calls" },
  ]);
  assert.equal(result.expected, 2);
  assert.equal(result.predicted, 3);
  assert.equal(result.truePositive, 2);
  assert.equal(result.falsePositive, 1);
  assert.equal(result.falseNegative, 0);
  assert.equal(result.precision, 2 / 3);
  assert.equal(result.recall, 1);
  assert.equal(result.f1, 0.8);
});

test("空基准集和空预测集有稳定定义", () => {
  assert.deepEqual(evaluateRelationQuality([], []), {
    expected: 0, predicted: 0, truePositive: 0, falsePositive: 0, falseNegative: 0,
    precision: 1, recall: 1, f1: 1,
  });
});
