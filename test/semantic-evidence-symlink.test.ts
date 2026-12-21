import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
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

test("semantic graph refuses symlinked compiler and runtime evidence outside workspace", async () => {
  const root = await mkdtemp(join(tmpdir(), "legacy-semantic-evidence-link-"));
  const outside = await mkdtemp(join(tmpdir(), "legacy-semantic-evidence-outside-"));
  try {
    const evidence = join(root, ".legacy-modernization", "semantic-evidence");
    await mkdir(evidence, { recursive: true });
    await writeFile(join(outside, "compiler.json"), JSON.stringify({
      schemaVersion: 1, producer: "outside-test",
      edges: [{
        source: { name: "source-secret" }, target: { name: "target-secret" },
        type: "calls", confidence: "high",
      }],
    }));
    await writeFile(join(outside, "runtime.json"), JSON.stringify({
      spans: [{
        spanId: "outside-span", name: "external-operation",
        attributes: { "service.name": "outside-secret-service" },
      }],
    }));
    await symlink(join(outside, "compiler.json"), join(evidence, "compiler.json"));
    await symlink(join(outside, "runtime.json"), join(evidence, "runtime.json"));

    const snapshot = await scanRepository(root);
    const graph = await buildSemanticGraph(root, snapshot, emptyAst);
    assert.equal(graph.coverage.externalEvidence["compiler.json"]?.loaded, false);
    assert.equal(graph.coverage.externalEvidence["runtime.json"]?.loaded, false);
    assert.equal(graph.edges.some((edge) => edge.evidence.kind === "compiler" || edge.evidence.kind === "runtime"), false);
    assert.equal(graph.nodes.some((node) => node.name.includes("outside-secret")), false);
  } finally {
    await rm(root, { recursive: true, force: true });
    await rm(outside, { recursive: true, force: true });
  }
});
