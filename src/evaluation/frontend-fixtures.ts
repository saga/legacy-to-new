import { adaptScipJsonIndex } from "../semantic/scip-adapter.js";
import { adaptClangAnalysisReport } from "../semantic/clang-adapter.js";
import type { AstSnapshot } from "../discovery/ast.js";
import { evaluateRelationQuality, type RelationAssertion, type RelationQualityMetrics } from "./quality-metrics.js";

export interface FrontendFixtureResult {
  frontend: "tree-sitter" | "scip-json-adapter" | "clang-ast-adapter";
  metrics: RelationQualityMetrics;
  unresolved: number;
  predictions: RelationAssertion[];
}

export interface FrontendFixtureEvaluation {
  schemaVersion: 1;
  fixture: "cross-frontend-virtual-call-contract";
  fixtureVersion: "1.0.0";
  expected: RelationAssertion[];
  frontends: FrontendFixtureResult[];
  scope: {
    kind: "adapter-contract-fixture";
    actualTreeSitterParser: false;
    actualScipIndexer: false;
    actualClangCompiler: false;
    limitations: string[];
  };
}

function leaf(value: string): string {
  return value.split(/[\/#]/).at(-1)?.split("(")[0]?.replace(/[.#:!?]+$/g, "") ?? value;
}

/**
 * 用同一份确定性的 golden 关系分别验证 Tree-sitter AST、SCIP JSON 和 Clang 报告适配器。
 * 此 fixture 比较适配器契约，不启动真实 Tree-sitter parser、SCIP indexer 或 Clang compiler。
 */
export function evaluateFrontendAdapterFixture(): FrontendFixtureEvaluation {
  const path = "src/payment.cpp";
  const ast: AstSnapshot = {
    schemaVersion: 1,
    generatedAt: "2026-12-23T00:00:00.000Z",
    generator: "tree-sitter-wasm",
    candidateFiles: 1,
    analyzedFiles: 1,
    parsedFiles: 1,
    truncated: false,
    parserCounts: { "tree-sitter": 1 },
    unsupportedExtensions: [],
    files: [{
      path,
      parser: "tree-sitter",
      language: "cpp",
      status: "parsed",
      symbols: [
        { name: "PaymentService", kind: "class", qualifiedName: "PaymentService", startLine: 1, endLine: 2 },
        { name: "execute", kind: "method", qualifiedName: "PaymentFlow::execute", startLine: 3, endLine: 5 },
      ],
      imports: [],
      calls: [{ callee: "service.commit", owner: "PaymentFlow::execute", line: 4 }],
      diagnostics: [],
    }],
  };
  const expected: RelationAssertion[] = [
    { source: "PaymentFlow::execute", target: "commit", type: "calls" },
  ];

  const treeSitterPredictions = ast.files.flatMap((file) => file.calls.map((call) => ({
    source: call.owner ?? file.path,
    target: call.callee.split(/::|\.|->/).at(-1) ?? call.callee,
    type: "calls",
  })));

  const scipSymbol = "scip-cpp npm frontend-fixture 1.0.0 src/payment.cpp/PaymentService#commit().";
  const scip = adaptScipJsonIndex({
    revision: "abcdef0123456789abcdef0123456789abcdef01",
    metadata: { toolInfo: { name: "frontend-fixture" } },
    documents: [{
      relativePath: path,
      occurrences: [
        { symbol: scipSymbol, symbolRoles: 1, range: [0, 0, 5] },
        { symbol: scipSymbol, range: [3, 10, 17] },
      ],
    }],
  }, ast, new Set([path]));
  const scipPredictions = scip.edges.map((edge) => ({
    source: edge.source.name,
    target: leaf(edge.target.name),
    type: edge.type,
  }));

  const clang = adaptClangAnalysisReport({
    schemaVersion: 1,
    compiler: "clang++",
    files: [{
      sourcePath: path,
      status: "passed",
      declarations: [
        {
          name: "BaseService",
          kind: "class",
          line: 1,
          bases: [],
          members: [{
            name: "commit", kind: "CXXMethodDecl", type: "bool ()",
            access: "public", virtual: true, pure: true,
          }],
        },
        {
          name: "PaymentService",
          kind: "class",
          line: 2,
          bases: [{ type: "BaseService", access: "public", virtual: false }],
          members: [{
            name: "commit", kind: "CXXMethodDecl", type: "bool ()",
            access: "public", virtual: true, pure: false,
          }],
        },
      ],
      virtualCalls: [{
        method: "commit",
        receiverType: "BaseService *",
        signature: "bool ()",
        caller: "PaymentFlow::execute",
        line: 4,
      }],
    }],
  }, new Set([path]));
  const clangPredictions = clang.edges.filter((edge) => edge.type === "calls").map((edge) => ({
    source: edge.source.name,
    target: edge.target.name.split("::").at(-1) ?? edge.target.name,
    type: edge.type,
  }));

  const frontends: FrontendFixtureResult[] = [
    {
      frontend: "tree-sitter",
      metrics: evaluateRelationQuality(expected, treeSitterPredictions),
      unresolved: 0,
      predictions: treeSitterPredictions,
    },
    {
      frontend: "scip-json-adapter",
      metrics: evaluateRelationQuality(expected, scipPredictions),
      unresolved: scip.issues.length,
      predictions: scipPredictions,
    },
    {
      frontend: "clang-ast-adapter",
      metrics: evaluateRelationQuality(expected, clangPredictions),
      unresolved: clang.unresolvedVirtualCalls,
      predictions: clangPredictions,
    },
  ];

  return {
    schemaVersion: 1,
    fixture: "cross-frontend-virtual-call-contract",
    fixtureVersion: "1.0.0",
    expected,
    frontends,
    scope: {
      kind: "adapter-contract-fixture",
      actualTreeSitterParser: false,
      actualScipIndexer: false,
      actualClangCompiler: false,
      limitations: [
        "Tree-sitter AST、SCIP JSON 和 Clang 报告为确定性 golden 输入，用于验证三个 adapter 的关系契约。",
        "目标名称统一为方法叶名称以比较调用关系；这不会比较完整符号身份、类型消歧或源码解析召回。",
        "未运行真实 parser/indexer/compiler，也未使用真实多语言或大型企业仓库语料。",
        "该 fixture 结果不能外推为项目整体准确率或运行时调用目标准确率。",
      ],
    },
  };
}
