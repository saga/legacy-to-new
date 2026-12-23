import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { scanRepository } from "../src/discovery/scanner.js";
import { buildSemanticGraph } from "../src/semantic/graph.js";
import type { AstSnapshot } from "../src/discovery/ast.js";

test("SemanticGraph 为各类边和 unresolved 统一保留 resolver provenance", async () => {
  const root = await mkdtemp(join(tmpdir(), "legacy-semantic-provenance-"));
  try {
    await mkdir(join(root, "src"), { recursive: true });
    await mkdir(join(root, "jobs"), { recursive: true });
    const evidence = join(root, ".legacy-modernization", "semantic-evidence");
    await mkdir(evidence, { recursive: true });

    await writeFile(join(root, "src", "index.ts"), "function run() { helper(); }\n");
    await writeFile(join(root, "src", "main.cpp"), [
      "void run() {",
      '  producer.publish("orders.created");',
      "}",
    ].join("\n"));
    await writeFile(join(root, "src", "DRIVER.cbl"), [
      "       IDENTIFICATION DIVISION.",
      "       PROGRAM-ID. DRIVER.",
      "       DATA DIVISION.",
      "       PROCEDURE DIVISION.",
      "           CALL WS-PROGRAM.",
      "           PERFORM DO-WORK.",
    ].join("\n"));
    await writeFile(join(root, "jobs", "main.jcl"), [
      "//PAYJOB JOB (ACCT)",
      "//STEP EXEC PGM=PAYROLL",
      "",
    ].join("\n"));

    await writeFile(join(evidence, "compiler.json"), JSON.stringify({
      schemaVersion: 1,
      producer: "test-compiler",
      edges: [{
        source: { repositoryId: "sample", file: "src/index.ts", symbol: "run" },
        target: { repositoryId: "sample", file: "src/index.ts", symbol: "helper" },
        type: "calls", line: 1, confidence: "high",
      }],
    }));
    await writeFile(join(evidence, "lsp.json"), JSON.stringify({
      schemaVersion: 1,
      producer: "test-lsp",
      edges: [{
        source: { repositoryId: "sample", file: "src/index.ts", symbol: "run" },
        target: { repositoryId: "sample", file: "src/main.cpp", symbol: "publish" },
        type: "references", line: 1, confidence: "medium",
      }],
    }));
    await writeFile(join(evidence, "repositories.json"), JSON.stringify({
      schemaVersion: 1,
      producer: "test-repository-map",
      edges: [{
        source: { repositoryId: "sample", name: "sample" },
        target: { repositoryUrl: "https://example.invalid/dep", name: "dep" },
        type: "depends_on", confidence: "high",
      }],
    }));
    await writeFile(join(evidence, "runtime.json"), JSON.stringify({
      spans: [
        {
          spanId: "parent", name: "run", attributes: {
            "service.name": "sample",
            "code.filepath": "src/index.ts",
            "code.function.name": "run",
          },
        },
        {
          spanId: "child", parentSpanId: "parent", name: "load",
          attributes: {
            "service.name": "sample",
            "code.filepath": "src/db.ts",
            "code.function.name": "Store.load",
            "db.sql.table": "orders",
            "db.operation.name": "SELECT",
          },
        },
      ],
    }));

    const snapshot = await scanRepository(root);
    const ast: AstSnapshot = {
      schemaVersion: 1, generatedAt: "2026-12-23T00:00:00.000Z",
      generator: "tree-sitter-wasm", candidateFiles: 1, analyzedFiles: 1,
      parsedFiles: 1, truncated: false, parserCounts: { "tree-sitter": 1 },
      unsupportedExtensions: [],
      files: [{
        path: "src/index.ts", parser: "tree-sitter", language: "typescript", status: "parsed",
        symbols: [{ name: "run", kind: "function", qualifiedName: "run", startLine: 1, endLine: 1 }],
        imports: [], calls: [{ callee: "helper", owner: "run", line: 1 }], diagnostics: [],
      }],
    };

    const graph = await buildSemanticGraph(root, snapshot, ast);
    assert.ok(graph.edges.length > 0);
    assert.ok(graph.edges.every((edge) =>
      Boolean(edge.evidence.resolver?.id) &&
      Boolean(edge.evidence.resolver?.version) &&
      Boolean(edge.evidence.resolver?.strategy) &&
      Boolean(edge.evidence.resolution) &&
      ["high", "medium", "low"].includes(edge.confidence)));

    const runtimeEdges = graph.edges.filter((edge) => edge.evidence.kind === "runtime");
    assert.ok(runtimeEdges.length > 0);
    assert.ok(runtimeEdges.every((edge) =>
      edge.evidence.resolution === "observed" &&
      edge.evidence.resolver?.id === "opentelemetry-runtime-evidence"));

    const syntaxEdges = graph.edges.filter((edge) => edge.evidence.kind === "tree-sitter-syntax");
    assert.ok(syntaxEdges.length > 0);
    assert.ok(syntaxEdges.every((edge) =>
      edge.evidence.resolution === "syntactic" &&
      edge.evidence.resolver?.id === "tree-sitter-ast"));

    for (const evidenceKind of ["compiler", "lsp", "cross-repository", "static-pattern", "cobol", "jcl"]) {
      const edges = graph.edges.filter((edge) => edge.evidence.kind === evidenceKind);
      assert.ok(edges.length > 0, "expected evidence kind: " + evidenceKind);
      assert.ok(edges.every((edge) => edge.evidence.resolver?.id));
    }

    const unresolved = graph.unresolved.find((item) => item.category === "dynamic-cobol-call");
    assert.ok(unresolved);
    assert.equal(unresolved.resolution, "unresolved");
    assert.equal(unresolved.confidence, "low");
    assert.deepEqual(unresolved.resolver, {
      id: "cobol-dynamic-call", version: "1.0.0", strategy: "same-file-move-literal",
    });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
