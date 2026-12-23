import assert from "node:assert/strict";
import test from "node:test";
import { evaluateFrontendAdapterFixture } from "../src/evaluation/frontend-fixtures.js";

test("Tree-sitter、SCIP 与 Clang adapters 在共享 golden 关系上可重复对照", () => {
  const result = evaluateFrontendAdapterFixture();
  assert.equal(result.fixture, "cross-frontend-virtual-call-contract");
  assert.equal(result.fixtureVersion, "1.0.0");
  assert.deepEqual(result.frontends.map((item) => item.frontend), [
    "tree-sitter", "scip-json-adapter", "clang-ast-adapter",
  ]);
  for (const frontend of result.frontends) {
    assert.equal(frontend.metrics.expected, 1);
    assert.equal(frontend.metrics.truePositive, 1, frontend.frontend);
    assert.equal(frontend.metrics.falsePositive, 0, frontend.frontend);
    assert.equal(frontend.metrics.falseNegative, 0, frontend.frontend);
    assert.equal(frontend.metrics.precision, 1, frontend.frontend);
    assert.equal(frontend.metrics.recall, 1, frontend.frontend);
    assert.equal(frontend.metrics.f1, 1, frontend.frontend);
    assert.equal(frontend.unresolved, 0, frontend.frontend);
  }
  assert.equal(result.scope.kind, "adapter-contract-fixture");
  assert.equal(result.scope.actualTreeSitterParser, false);
  assert.equal(result.scope.actualScipIndexer, false);
  assert.equal(result.scope.actualClangCompiler, false);
  assert.ok(result.scope.limitations.length >= 3);
});
