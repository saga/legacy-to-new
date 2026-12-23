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
  assert.equal(result.issues[0]?.resolution, "unresolved");
  assert.equal(result.issues[0]?.confidence, "low");
  assert.deepEqual(result.issues[0]?.resolver, {
    id: "clang-ast-adapter", version: "1.0.0", strategy: "clang-analysis-failed",
  });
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
        sourcePath: "src/payment.cpp", status: "passed", declarations: [
          { name: "BaseService", kind: "class", line: 1, bases: [],
            members: [{ name: "commit", kind: "CXXMethodDecl", type: "bool ()",
              access: "public", virtual: true, pure: true }] },
          { name: "PaymentService", kind: "class", line: 2,
            bases: [{ type: "BaseService", access: "public", virtual: false }],
            members: [{ name: "commit", kind: "CXXMethodDecl", type: "bool ()",
              access: "public", virtual: true, pure: false }] },
        ],
        virtualCalls: [{
          method: "commit", receiverType: "BaseService *", signature: "bool ()",
          caller: "PaymentFlow::execute", line: 24,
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
    assert.equal(coverage?.declarations, 2);
    assert.equal(graph.edges.filter((edge) => edge.evidence.kind === "compiler").length, 4);
    assert.equal(coverage?.virtualCalls, 1);
    assert.equal(coverage?.virtualCallCandidateEdges, 1);
    assert.equal(coverage?.unresolvedVirtualCalls, 0);
    const virtualCall = graph.edges.find((edge) => edge.type === "calls" && edge.evidence.path === "src/payment.cpp");
    assert.equal(virtualCall?.evidence.resolution, "inferred");
    assert.equal(virtualCall?.evidence.resolver?.id, "clang-ast-adapter");
    assert.ok(graph.edges.some((edge) => edge.type === "inherits"));
    assert.ok(graph.edges.some((edge) => edge.type === "contains"));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});


test("Clang 虚调用只生成报告内可见的 override 候选集合", () => {
  const result = adaptClangAnalysisReport({
    schemaVersion: 1, compiler: "clang++",
    files: [{
      sourcePath: "src/payment.cpp", status: "passed",
      declarations: [
        { name: "BaseService", kind: "class", line: 1, bases: [],
          members: [{ name: "commit", kind: "CXXMethodDecl", type: "bool ()",
            access: "public", virtual: true, pure: true }] },
        { name: "PaymentService", kind: "class", line: 8,
          bases: [{ type: "BaseService", access: "public", virtual: false }],
          members: [{ name: "commit", kind: "CXXMethodDecl", type: "bool ()",
            access: "public", virtual: true, pure: false }] },
      ],
      virtualCalls: [{
        method: "commit", receiverType: "BaseService *", signature: "bool ()",
        caller: "PaymentFlow::execute", line: 24,
      }],
    }],
  }, new Set(["src/payment.cpp"]));

  const calls = result.edges.filter((edge) => edge.type === "calls");
  assert.equal(result.virtualCalls, 1);
  assert.equal(result.virtualCallCandidateEdges, 1);
  assert.equal(result.unresolvedVirtualCalls, 0);
  assert.equal(calls.length, 1);
  assert.equal(calls[0]?.source.name, "PaymentFlow::execute");
  assert.equal(calls[0]?.target.name, "PaymentService::commit");
  assert.equal(calls[0]?.confidence, "medium");
  assert.equal(calls[0]?.resolution, "inferred");
  assert.equal(calls[0]?.resolver?.id, "clang-ast-adapter");
  assert.deepEqual(calls[0]?.candidateTargets, ["PaymentService::commit"]);
  assert.match(calls[0]?.detail ?? "", /不证明运行时对象类型/);
});

test("Clang 虚调用目标有多个 override 时不静默挑选", () => {
  const result = adaptClangAnalysisReport({
    schemaVersion: 1, compiler: "clang++",
    files: [{
      sourcePath: "src/payment.cpp", status: "passed",
      declarations: [
        { name: "BaseService", kind: "class", bases: [],
          members: [{ name: "commit", kind: "CXXMethodDecl", type: "bool ()",
            virtual: true, pure: true }] },
        { name: "OnlineService", kind: "class", bases: [{ type: "BaseService", virtual: false }],
          members: [{ name: "commit", kind: "CXXMethodDecl", type: "bool ()", virtual: true, pure: false }] },
        { name: "BatchService", kind: "class", bases: [{ type: "BaseService", virtual: false }],
          members: [{ name: "commit", kind: "CXXMethodDecl", type: "bool ()", virtual: true, pure: false }] },
      ],
      virtualCalls: [{ method: "commit", receiverType: "BaseService &", signature: "bool ()", line: 30 }],
    }],
  }, new Set(["src/payment.cpp"]));

  assert.equal(result.virtualCallCandidateEdges, 2);
  assert.equal(result.edges.filter((edge) => edge.type === "calls").length, 2);
  assert.ok(result.edges.filter((edge) => edge.type === "calls").every((edge) =>
    edge.resolution === "ambiguous" && edge.resolver?.id === "clang-ast-adapter"));
  assert.deepEqual(result.issues.find((issue) => issue.category === "clang-virtual-call-ambiguous")?.candidateTargets,
    ["BatchService::commit", "OnlineService::commit"]);
  const ambiguousIssue = result.issues.find((issue) => issue.category === "clang-virtual-call-ambiguous");
  assert.ok(ambiguousIssue);
  assert.equal(ambiguousIssue.resolution, "ambiguous");
  assert.equal(ambiguousIssue.confidence, "low");
  assert.deepEqual(ambiguousIssue.resolver, {
    id: "clang-ast-adapter", version: "1.0.0", strategy: "virtual-override-candidate-collection",
  });
  assert.deepEqual(ambiguousIssue.candidateTargets, ["BatchService::commit", "OnlineService::commit"]);
});


test("Clang 报告跨翻译单元聚合基类、override 和调用点", () => {
  const result = adaptClangAnalysisReport({
    schemaVersion: 1,
    compiler: "clang++",
    files: [
      {
        sourcePath: "src/base.cpp",
        status: "passed",
        declarations: [{
          name: "BaseProcessor",
          kind: "class",
          line: 3,
          bases: [],
          members: [{
            name: "process", kind: "CXXMethodDecl", type: "int ()",
            access: "public", virtual: true, pure: true,
          }],
        }],
      },
      {
        sourcePath: "src/derived.cpp",
        status: "passed",
        declarations: [{
          name: "PaymentProcessor",
          kind: "class",
          line: 8,
          bases: [{ type: "BaseProcessor", access: "public", virtual: false }],
          members: [{
            name: "process", kind: "CXXMethodDecl", type: "int ()",
            access: "public", virtual: true, pure: false,
          }],
        }],
      },
      {
        sourcePath: "src/flow.cpp",
        status: "passed",
        declarations: [],
        virtualCalls: [{
          method: "process",
          receiverType: "BaseProcessor *",
          signature: "int ()",
          caller: "PaymentFlow::execute",
          line: 22,
        }],
      },
    ],
  }, new Set(["src/base.cpp", "src/derived.cpp", "src/flow.cpp"]));

  assert.deepEqual(result.coveredPaths, ["src/base.cpp", "src/derived.cpp", "src/flow.cpp"]);
  assert.equal(result.virtualCalls, 1);
  assert.equal(result.unresolvedVirtualCalls, 0);
  const call = result.edges.find((edge) => edge.type === "calls");
  assert.ok(call);
  assert.equal(call.source.file, "src/flow.cpp");
  assert.equal(call.target.file, "src/derived.cpp");
  assert.equal(call.target.name, "PaymentProcessor::process");
  assert.equal(call.resolution, "inferred");
  assert.deepEqual(call.candidateTargets, ["PaymentProcessor::process"]);
});
