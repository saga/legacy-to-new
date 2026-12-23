import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { scanRepository } from "../src/discovery/scanner.js";
import { buildSemanticGraph } from "../src/semantic/graph.js";
import type { AstSnapshot } from "../src/discovery/ast.js";

test("SemanticGraph 保留动态回调 Resolver 来源、版本和 resolution", async () => {
  const root = await mkdtemp(join(tmpdir(), "legacy-dynamic-provenance-"));
  try {
    await mkdir(join(root, "src"), { recursive: true });
    await writeFile(join(root, "src", "index.ts"), [
      "function onSaved() {}",
      "function bind(target: EventTarget) {",
      "  target.addEventListener('saved', onSaved);",
      "}",
    ].join("\n"));

    const snapshot = await scanRepository(root);
    const ast: AstSnapshot = {
      schemaVersion: 1, generatedAt: "2026-12-23T00:00:00.000Z",
      generator: "tree-sitter-wasm", candidateFiles: 1, analyzedFiles: 1,
      parsedFiles: 1, truncated: false, parserCounts: { "tree-sitter": 1 },
      unsupportedExtensions: [],
      files: [{
        path: "src/index.ts", parser: "tree-sitter", language: "typescript", status: "parsed",
        symbols: [
          { name: "onSaved", kind: "function", qualifiedName: "onSaved", startLine: 1, endLine: 1 },
          { name: "bind", kind: "function", qualifiedName: "bind", startLine: 2, endLine: 4 },
        ],
        imports: [], calls: [], diagnostics: [],
      }],
    };
    const graph = await buildSemanticGraph(root, snapshot, ast);
    const edge = graph.edges.find((item) =>
      item.type === "invokes" && item.evidence.path === "src/index.ts" &&
      item.evidence.detail?.includes("回调注册参数"));

    assert.ok(edge);
    assert.equal(edge.confidence, "low");
    assert.equal(edge.evidence.resolution, "inferred");
    assert.deepEqual(edge.evidence.resolver, {
      id: "callback-registration-static", version: "1.0.0", strategy: "callback-registration",
    });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
