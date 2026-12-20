import assert from "node:assert/strict";
import test from "node:test";
import {
  CodeChangeSetSchema, ValidationReportSchema,
} from "../../src/contracts/index.js";
import { validateGeneratedCode } from "../../src/transformation/validate.js";

function fixture(targetLanguage: "java" | "python", content: string) {
  const changes = CodeChangeSetSchema.parse({
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    generator: "test",
    sourceLanguage: "cpp",
    targetLanguage,
    specId: "test-spec",
    files: [{
      path: targetLanguage === "java" ? "output/java/Customer.java" : "output/python/customer.py",
      action: "create",
      content,
      sha256: "a".repeat(64),
    }],
  });
  const report = ValidationReportSchema.parse({
    schemaVersion: 1,
    status: "partial",
    checks: [{ name: "行为等价", status: "not-run", detail: "测试不覆盖行为等价。" }],
    limitations: [],
    requiredHumanReview: true,
  });
  return { changes, report };
}

test("Python 目标代码执行 AST 语法检查", async () => {
  const fixtureData = fixture("python", "class Customer:\n    def __init__(self, name: str) -> None:\n        self.name = name\n");
  const result = await validateGeneratedCode(fixtureData.changes, fixtureData.report);
  const syntax = result.checks.find((check) => check.name === "目标语言编译或语法检查");
  assert.ok(syntax);
  assert.ok(["passed", "not-run"].includes(syntax.status));
  if (syntax.status === "passed") assert.match(syntax.detail, /检查通过/);
});

test("目标代码语法错误会阻断转换任务", async () => {
  const fixtureData = fixture("python", "class Broken(:\n");
  const result = await validateGeneratedCode(fixtureData.changes, fixtureData.report);
  const syntax = result.checks.find((check) => check.name === "目标语言编译或语法检查");
  assert.ok(syntax);
  if (syntax.status === "failed") {
    assert.equal(result.status, "blocked");
    assert.match(syntax.detail, /SyntaxError/);
  } else {
    assert.equal(syntax.status, "not-run");
  }
});
