import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import test from "node:test";
import { scanRepository } from "../src/discovery/scanner.js";
import { buildSemanticGraph } from "../src/semantic/graph.js";
import type { AstSnapshot } from "../src/discovery/ast.js";

const emptyAst: AstSnapshot = {
  schemaVersion: 1, generatedAt: "2026-12-21T00:00:00.000Z",
  generator: "tree-sitter-wasm", candidateFiles: 0, analyzedFiles: 0,
  parsedFiles: 0, truncated: false, parserCounts: {}, unsupportedExtensions: [], files: [],
};

test("COBOL data declarations produce a sourced hierarchy and simple local data-flow candidates", async () => {
  const root = await mkdtemp(join(tmpdir(), "legacy-cobol-data-flow-"));
  try {
    await writeFile(join(root, "FLOW.cbl"), [
      "       IDENTIFICATION DIVISION.",
      "       PROGRAM-ID. FLOW.",
      "       DATA DIVISION.",
      "       WORKING-STORAGE SECTION.",
      "       01 WS-RECORD.",
      "          05 WS-SOURCE PIC 9(5).",
      "          05 WS-TARGET PIC 9(5).",
      "       77 WS-STANDALONE PIC X(3).",
      "       PROCEDURE DIVISION.",
      "           MOVE WS-SOURCE TO WS-TARGET.",
      "           COMPUTE WS-TARGET = WS-SOURCE * 2.",
      "           MOVE WS-MISSING TO WS-TARGET.",
      "",
    ].join("\n"));
    const snapshot = await scanRepository(root);
    const graph = await buildSemanticGraph(root, snapshot, emptyAst);
    const program = graph.nodes.find((node) => node.kind === "program" && node.name === "FLOW");
    const record = graph.nodes.find((node) => node.kind === "symbol" && node.name === "FLOW::WS-RECORD");
    const source = graph.nodes.find((node) => node.kind === "symbol" && node.name === "FLOW::WS-RECORD::WS-SOURCE");
    const target = graph.nodes.find((node) => node.kind === "symbol" && node.name === "FLOW::WS-RECORD::WS-TARGET");
    const standalone = graph.nodes.find((node) => node.kind === "symbol" && node.name === "FLOW::WS-STANDALONE");
    assert.ok(program && record && source && target && standalone);
    assert.equal(source.attributes?.symbolKind, "data-item");
    assert.equal(source.attributes?.dataLevel, 5);
    assert.equal(source.attributes?.picture, "9(5)");
    assert.ok(graph.edges.some((edge) => edge.source === program.id && edge.target === record.id && edge.type === "contains"));
    assert.ok(graph.edges.some((edge) => edge.source === record.id && edge.target === source.id && edge.type === "contains"));
    assert.ok(graph.edges.some((edge) => edge.source === source.id && edge.target === target.id &&
      edge.type === "data_flow" && edge.evidence.detail?.includes("COBOL MOVE")));
    assert.ok(graph.edges.some((edge) => edge.source === program.id && edge.target === source.id && edge.type === "reads_data"));
    assert.ok(graph.edges.some((edge) => edge.source === program.id && edge.target === target.id && edge.type === "writes_data"));
    assert.ok(graph.unresolved.some((item) =>
      item.category === "cobol-data-reference" && item.detail.includes("WS-MISSING")));
    assert.ok(graph.edges.filter((edge) => edge.type === "data_flow").every((edge) => edge.confidence !== "high"));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});


test("COBOL data-flow resolver never guesses among duplicate unqualified field names", async () => {
  const root = await mkdtemp(join(tmpdir(), "legacy-cobol-ambiguous-fields-"));
  try {
    await writeFile(join(root, "AMBIG.cbl"), [
      "       IDENTIFICATION DIVISION.",
      "       PROGRAM-ID. AMBIG.",
      "       DATA DIVISION.",
      "       WORKING-STORAGE SECTION.",
      "       01 RECORD-A.",
      "          05 WS-AMOUNT PIC 9(5).",
      "       01 RECORD-B.",
      "          05 WS-AMOUNT PIC 9(5).",
      "       01 RECORD-OUT.",
      "          05 WS-TOTAL PIC 9(7).",
      "       PROCEDURE DIVISION.",
      "           MOVE WS-AMOUNT TO WS-TOTAL.",
      "",
    ].join("\n"));
    const snapshot = await scanRepository(root);
    const graph = await buildSemanticGraph(root, snapshot, emptyAst);
    const duplicateSources = graph.nodes.filter((node) =>
      node.kind === "symbol" && node.name.endsWith("::WS-AMOUNT"));
    const total = graph.nodes.find((node) =>
      node.kind === "symbol" && node.name === "AMBIG::RECORD-OUT::WS-TOTAL");
    assert.equal(duplicateSources.length, 2);
    assert.ok(total);
    assert.ok(graph.unresolved.some((item) =>
      item.category === "cobol-data-reference" && item.detail.includes("multiple declarations")));
    assert.equal(graph.edges.some((edge) =>
      edge.type === "data_flow" && edge.target === total.id &&
      duplicateSources.some((source) => source.id === edge.source)), false);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
