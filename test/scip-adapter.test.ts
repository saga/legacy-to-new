import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { scanRepository } from "../src/discovery/scanner.js";
import { buildSemanticGraph } from "../src/semantic/graph.js";
import { adaptScipJsonIndex } from "../src/semantic/scip-adapter.js";
import type { AstSnapshot } from "../src/discovery/ast.js";

const ast: AstSnapshot = {
  schemaVersion: 1, generatedAt: "2026-12-23T00:00:00.000Z",
  generator: "tree-sitter-wasm", candidateFiles: 2, analyzedFiles: 2,
  parsedFiles: 2, truncated: false, parserCounts: {}, unsupportedExtensions: [],
  files: [
    { path: "src/main.ts", parser: "tree-sitter", language: "typescript", status: "parsed",
      symbols: [{ name: "run", kind: "function", qualifiedName: "run", startLine: 1, endLine: 8 }],
      imports: [], calls: [{ callee: "save", owner: "run", line: 4 }], diagnostics: [] },
    { path: "src/target.ts", parser: "tree-sitter", language: "typescript", status: "parsed",
      symbols: [{ name: "save", kind: "function", qualifiedName: "save", startLine: 1, endLine: 3 }],
      imports: [], calls: [], diagnostics: [] },
  ],
};

test("SCIP JSON 按文档覆盖和定义符号绑定跨文件引用", () => {
  const symbol = "scip-typescript npm app 1.0.0 src/target.ts/save().";
  const result = adaptScipJsonIndex({
    metadata: { toolInfo: { name: "scip-typescript", version: "1.0.0" }, projectRoot: "file:///workspace" },
    revision: "a".repeat(40),
    documents: [
      { relativePath: "src/main.ts", language: "typescript", occurrences: [
        { range: [3, 12, 16], symbol, symbolRoles: 0 },
      ] },
      { relativePath: "src/target.ts", language: "typescript", occurrences: [
        { range: [0, 0, 4], symbol, symbolRoles: 1 },
      ] },
    ],
  }, ast, new Set(["src/main.ts", "src/target.ts"]));

  assert.equal(result.producer, "scip-typescript");
  assert.equal(result.revision, "a".repeat(40));
  assert.equal(result.coveredFiles, 2);
  assert.equal(result.definitions, 1);
  assert.equal(result.boundReferences, 1);
  assert.equal(result.unresolvedReferences, 0);
  assert.equal(result.edges[0]?.type, "calls");
  assert.equal(result.edges[0]?.source.symbol, "run");
  assert.equal(result.edges[0]?.target.file, "src/target.ts");
  assert.equal(result.edges[0]?.line, 4);
});

test("SCIP 缺失目标定义时显式保留 unresolved", () => {
  const result = adaptScipJsonIndex({
    documents: [{ relative_path: "src/main.ts", occurrences: [
      { range: [1, 0, 3], symbol: "scip-typescript npm app 1.0.0 src/missing().", symbol_roles: 0 },
    ] }],
  }, ast, new Set(["src/main.ts"]));
  assert.equal(result.edges.length, 0);
  assert.equal(result.unresolvedReferences, 1);
  assert.equal(result.issues[0]?.category, "scip-unresolved-reference");
  assert.equal(result.issues[0]?.resolution, "unresolved");
  assert.equal(result.issues[0]?.confidence, "low");
  assert.deepEqual(result.issues[0]?.resolver, {
    id: "scip-json-adapter", version: "1.0.0", strategy: "scip-unresolved-reference",
  });
});


test("SemanticGraph 通过 scip.json 导入编译器关系和逐文件覆盖路径", async () => {
  const root = await mkdtemp(join(tmpdir(), "legacy-scip-semantic-"));
  try {
    await mkdir(join(root, "src"), { recursive: true });
    const evidenceDir = join(root, ".legacy-modernization", "semantic-evidence");
    await mkdir(evidenceDir, { recursive: true });
    await writeFile(join(root, "src", "main.ts"), [
      "export function run() {",
      "  const value = 1;",
      "  return save(value);",
      "}",
    ].join("\n"));
    await writeFile(join(root, "src", "target.ts"), [
      "export function save(value: number) {",
      "  return value;",
      "}",
    ].join("\n"));

    const symbol = "scip-typescript npm app 1.0.0 src/target.ts/save().";
    await writeFile(join(evidenceDir, "scip.json"), JSON.stringify({
      revision: "a".repeat(40),
      metadata: { toolInfo: { name: "scip-typescript", version: "1.0.0" } },
      documents: [
        { relativePath: "src/main.ts", occurrences: [
          { range: [2, 9, 13], symbol, symbolRoles: 0 },
        ] },
        { relativePath: "src/target.ts", occurrences: [
          { range: [0, 16, 20], symbol, symbolRoles: 1 },
        ] },
      ],
    }));

    const snapshot = await scanRepository(root);
    const ast: AstSnapshot = {
      schemaVersion: 1, generatedAt: "2026-12-23T00:00:00.000Z",
      generator: "tree-sitter-wasm", candidateFiles: 2, analyzedFiles: 2,
      parsedFiles: 2, truncated: false, parserCounts: {}, unsupportedExtensions: [],
      files: [
        { path: "src/main.ts", parser: "tree-sitter", language: "typescript", status: "parsed",
          symbols: [{ name: "run", kind: "function", qualifiedName: "run", startLine: 1, endLine: 4 }],
          imports: [], calls: [{ callee: "save", owner: "run", line: 3 }], diagnostics: [] },
        { path: "src/target.ts", parser: "tree-sitter", language: "typescript", status: "parsed",
          symbols: [{ name: "save", kind: "function", qualifiedName: "save", startLine: 1, endLine: 3 }],
          imports: [], calls: [], diagnostics: [] },
      ],
    };
    const graph = await buildSemanticGraph(root, snapshot, ast);
    const coverage = graph.coverage.externalEvidence["scip.json"];
    assert.equal(coverage?.loaded, true);
    assert.equal(coverage?.coveredFiles, 2);
    assert.deepEqual(coverage?.coveredPaths, ["src/main.ts", "src/target.ts"]);
    assert.equal(coverage?.boundReferences, 1);
    assert.equal(coverage?.unresolvedReferences, 0);
    const compilerEdge = graph.edges.find((edge) => edge.evidence.kind === "compiler");
    assert.equal(compilerEdge?.type, "calls");
    assert.equal(compilerEdge?.evidence.revision, "a".repeat(40));
    assert.equal(compilerEdge?.confidence, "high");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});


test("重复文档只计入一次文件覆盖，仓库外路径被拒绝", () => {
  const result = adaptScipJsonIndex({
    documents: [
      { relativePath: "src/main.ts", occurrences: [] },
      { relative_path: "src/main.ts", occurrences: [] },
      { relativePath: "../outside.ts", occurrences: [] },
    ],
  }, ast, new Set(["src/main.ts"]));
  assert.equal(result.coveredFiles, 1);
  assert.deepEqual(result.coveredPaths, ["src/main.ts"]);
  assert.equal(result.issues.length, 2);
  assert.ok(result.issues.every((issue) => issue.category === "scip-invalid-document"));
});

test("多个相同 SCIP 定义不会被自动选取", () => {
  const symbol = "scip-typescript npm app 1.0.0 src/target.ts/save().";
  const result = adaptScipJsonIndex({
    documents: [
      { relativePath: "src/main.ts", occurrences: [
        { range: [3, 12, 16], symbol, symbolRoles: 0 },
      ] },
      { relativePath: "src/target.ts", occurrences: [
        { range: [0, 0, 4], symbol, symbolRoles: 1 },
      ] },
      { relativePath: "src/other.ts", occurrences: [
        { range: [0, 0, 4], symbol, symbolRoles: 1 },
      ] },
    ],
  }, ast, new Set(["src/main.ts", "src/target.ts", "src/other.ts"]));
  assert.equal(result.edges.length, 0);
  assert.equal(result.unresolvedReferences, 1);
  assert.equal(result.issues[0]?.category, "scip-ambiguous-definition");
  assert.equal(result.issues[0]?.resolution, "ambiguous");
  assert.equal(result.issues[0]?.confidence, "low");
  assert.deepEqual(result.issues[0]?.resolver, {
    id: "scip-json-adapter", version: "1.0.0", strategy: "unique-definition-binding",
  });
  assert.deepEqual(result.issues[0]?.candidateTargets, ["src/other.ts:1", "src/target.ts:1"]);
});
