import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { scanRepository } from "../src/discovery/scanner.js";
import { buildSemanticGraph } from "../src/semantic/graph.js";
import type { AstSnapshot } from "../src/discovery/ast.js";
import { adaptClangAnalysisReport } from "../src/semantic/clang-adapter.js";

test("Clang AST 报告转换为继承与成员结构编译器证据", () => {
  const result = adaptClangAnalysisReport({
    schemaVersion: 1, generator: "clang-ast-json", compiler: "clang++",
    status: "passed",
    files: [{
      sourcePath: "src/payment.cpp", status: "passed",
      declarations: [{
        name: "PaymentService", kind: "class", line: 12,
        bases: [{ type: "BaseService", access: "public", virtual: false }],
        members: [
          { name: "commit", kind: "CXXMethodDecl", type: "bool ()", access: "public", virtual: true, pure: false },
          { name: "amount", kind: "FieldDecl", type: "long", access: "private", virtual: false, pure: false },
        ],
      }],
    }],
  }, new Set(["src/payment.cpp"]));

  assert.equal(result.coveredFiles, 1);
  assert.deepEqual(result.coveredPaths, ["src/payment.cpp"]);
  assert.equal(result.declarations, 1);
  assert.equal(result.edges.length, 3);
  assert.equal(result.edges.filter((edge) => edge.type === "inherits").length, 1);
  assert.equal(result.edges.filter((edge) => edge.type === "contains").length, 2);
  assert.match(result.edges.find((edge) => edge.target.name === "PaymentService::commit")?.detail ?? "", /virtual=true/);
});

test("Clang 失败翻译单元不生成关系", () => {
  const result = adaptClangAnalysisReport({
    schemaVersion: 1, compiler: "clang++",
    files: [{ sourcePath: "src/payment.cpp", status: "failed", declarations: [] }],
  }, new Set(["src/payment.cpp"]));
  assert.equal(result.coveredFiles, 0);
  assert.equal(result.edges.length, 0);
  assert.equal(result.issues[0]?.category, "clang-analysis-failed");
});


test("SemanticGraph 自动导入 cpp-semantic 产物和逐文件编译器覆盖", async () => {
  const root = await mkdtemp(join(tmpdir(), "legacy-clang-semantic-"));
  try {
    await mkdir(join(root, "src"), { recursive: true });
    await writeFile(join(root, "src", "payment.cpp"), [
      "class BaseService {};",
      "class PaymentService : public BaseService {",
      "public:",
      "  virtual bool commit();",
      "};",
    ].join("\n"));
    const reportDirectory = join(root, ".legacy-modernization", "evidence", "ast");
    await mkdir(reportDirectory, { recursive: true });
    await writeFile(join(reportDirectory, "cpp-clang-semantic.json"), JSON.stringify({
      schemaVersion: 1, generator: "clang-ast-json", status: "passed", compiler: "clang++",
      files: [{
        sourcePath: "src/payment.cpp", status: "passed", declarations: [{
          name: "PaymentService", kind: "class", line: 2,
          bases: [{ type: "BaseService", access: "public", virtual: false }],
          members: [{ name: "commit", kind: "CXXMethodDecl", type: "bool ()",
            access: "public", virtual: true, pure: false }],
        }],
      }],
    }));

    const snapshot = await scanRepository(root);
    const ast: AstSnapshot = {
      schemaVersion: 1, generatedAt: "2026-12-23T00:00:00.000Z",
      generator: "tree-sitter-wasm", candidateFiles: 0, analyzedFiles: 0,
      parsedFiles: 0, truncated: false, parserCounts: {}, unsupportedExtensions: [], files: [],
    };
    const graph = await buildSemanticGraph(root, snapshot, ast);
    const coverage = graph.coverage.externalEvidence["cpp-clang-semantic.json"];
    assert.equal(coverage?.loaded, true);
    assert.equal(coverage?.coveredFiles, 1);
    assert.deepEqual(coverage?.coveredPaths, ["src/payment.cpp"]);
    assert.equal(coverage?.declarations, 1);
    assert.equal(graph.edges.filter((edge) => edge.evidence.kind === "compiler").length, 2);
    assert.ok(graph.edges.some((edge) => edge.type === "inherits"));
    assert.ok(graph.edges.some((edge) => edge.type === "contains"));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
