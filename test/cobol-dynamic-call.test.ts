import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { scanRepository } from "../src/discovery/scanner.js";
import { buildSemanticGraph } from "../src/semantic/graph.js";
import type { AstSnapshot } from "../src/discovery/ast.js";

const emptyAst: AstSnapshot = {
  schemaVersion: 1, generatedAt: "2026-12-23T00:00:00.000Z",
  generator: "tree-sitter-wasm", candidateFiles: 0, analyzedFiles: 0,
  parsedFiles: 0, truncated: false, parserCounts: {}, unsupportedExtensions: [], files: [],
};

test("SemanticGraph 将唯一 COBOL CALL identifier 赋值作为中置信度候选导入", async () => {
  const root = await mkdtemp(join(tmpdir(), "legacy-cobol-dynamic-call-"));
  try {
    await writeFile(join(root, "DRIVER.cbl"), [
      "       IDENTIFICATION DIVISION.",
      "       PROGRAM-ID. DRIVER.",
      "       DATA DIVISION.",
      "       WORKING-STORAGE SECTION.",
      "       01 WS-PROGRAM PIC X(8).",
      "       PROCEDURE DIVISION.",
      "           MOVE 'PAYMENT' TO WS-PROGRAM.",
      "           CALL WS-PROGRAM.",
      "",
    ].join("\n"));
    const snapshot = await scanRepository(root);
    const graph = await buildSemanticGraph(root, snapshot, emptyAst);
    const driver = graph.nodes.find((node) => node.kind === "program" && node.name === "DRIVER");
    const payment = graph.nodes.find((node) => node.kind === "program" && node.name === "PAYMENT");
    assert.ok(driver && payment);
    const edge = graph.edges.find((item) => item.source === driver.id && item.target === payment.id &&
      item.type === "invokes" && item.evidence.path === "DRIVER.cbl");
    assert.equal(edge?.confidence, "medium");
    assert.equal(edge?.evidence.resolution, "inferred");
    assert.deepEqual(edge?.evidence.resolver, {
      id: "cobol-dynamic-call", version: "1.0.0", strategy: "same-file-move-literal",
    });
    assert.match(edge?.evidence.detail ?? "", /MOVE 字面量/);
    assert.ok(!graph.unresolved.some((item) => item.category === "dynamic-cobol-call"));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});


test("SemanticGraph 对无法证明的 COBOL CALL 保留 low-confidence resolver 记录", async () => {
  const root = await mkdtemp(join(tmpdir(), "legacy-cobol-dynamic-unresolved-"));
  try {
    await writeFile(join(root, "DRIVER.cbl"), [
      "       IDENTIFICATION DIVISION.",
      "       PROGRAM-ID. DRIVER.",
      "       DATA DIVISION.",
      "       WORKING-STORAGE SECTION.",
      "       01 WS-PROGRAM PIC X(8).",
      "       PROCEDURE DIVISION.",
      "           CALL WS-PROGRAM.",
      "",
    ].join("\n"));
    const snapshot = await scanRepository(root);
    const graph = await buildSemanticGraph(root, snapshot, emptyAst);
    const issue = graph.unresolved.find((item) => item.category === "dynamic-cobol-call");
    assert.ok(issue);
    assert.equal(issue.resolution, "unresolved");
    assert.equal(issue.confidence, "low");
    assert.deepEqual(issue.resolver, {
      id: "cobol-dynamic-call", version: "1.0.0", strategy: "same-file-move-literal",
    });
    assert.equal(issue.path, "DRIVER.cbl");
    assert.equal(issue.line, 7);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});


test("SemanticGraph 将跨字段 MOVE 链解析为唯一 COBOL CALL 候选", async () => {
  const root = await mkdtemp(join(tmpdir(), "legacy-cobol-move-chain-"));
  try {
    await writeFile(join(root, "DRIVER.cbl"), [
      "       IDENTIFICATION DIVISION.",
      "       PROGRAM-ID. DRIVER.",
      "       DATA DIVISION.",
      "       WORKING-STORAGE SECTION.",
      "       01 WS-SOURCE PIC X(8).",
      "       01 WS-MIDDLE PIC X(8).",
      "       01 WS-PROGRAM PIC X(8).",
      "       PROCEDURE DIVISION.",
      "           MOVE 'PAYMENT' TO WS-SOURCE.",
      "           MOVE WS-SOURCE TO WS-MIDDLE.",
      "           MOVE WS-MIDDLE TO WS-PROGRAM.",
      "           CALL WS-PROGRAM.",
      "",
    ].join("\n"));
    const snapshot = await scanRepository(root);
    const graph = await buildSemanticGraph(root, snapshot, emptyAst);
    const driver = graph.nodes.find((node) => node.kind === "program" && node.name === "DRIVER");
    const payment = graph.nodes.find((node) => node.kind === "program" && node.name === "PAYMENT");
    assert.ok(driver && payment);
    const edge = graph.edges.find((item) =>
      item.source === driver.id && item.target === payment.id &&
      item.type === "invokes" && item.evidence.path === "DRIVER.cbl");
    assert.ok(edge);
    assert.equal(edge.confidence, "medium");
    assert.equal(edge.evidence.resolution, "inferred");
    assert.deepEqual(edge.evidence.resolver, {
      id: "cobol-dynamic-call", version: "1.0.0", strategy: "same-file-move-literal",
    });
    assert.ok(!graph.unresolved.some((item) => item.category === "dynamic-cobol-call"));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
