import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { scanRepository } from "../src/discovery/scanner.js";
import { buildSemanticGraph, scipRevisionMatches } from "../src/semantic/graph.js";
import type { AstSnapshot } from "../src/discovery/ast.js";

const ast: AstSnapshot = {
  schemaVersion: 1, generatedAt: "2026-12-23T00:00:00.000Z",
  generator: "tree-sitter-wasm", candidateFiles: 1, analyzedFiles: 1,
  parsedFiles: 1, truncated: false, parserCounts: { "tree-sitter": 1 }, unsupportedExtensions: [],
  files: [{
    path: "src/index.ts", parser: "tree-sitter", language: "typescript", status: "parsed",
    symbols: [
      { name: "entry", kind: "function", qualifiedName: "entry", startLine: 1, endLine: 3 },
      { name: "helper", kind: "function", qualifiedName: "helper", startLine: 4, endLine: 6 },
    ],
    imports: [],
    calls: [{ callee: "helper", owner: "entry", line: 2 }],
    diagnostics: [],
  }],
};

async function createRepository(revision: string) {
  const root = await mkdtemp(join(tmpdir(), "legacy-scip-authority-"));
  await mkdir(join(root, "src"), { recursive: true });
  await mkdir(join(root, ".legacy-modernization", "semantic-evidence"), { recursive: true });
  await writeFile(join(root, "src", "index.ts"), "function entry() { helper(); }\nfunction helper() {}\n");
  await writeFile(join(root, ".legacy-modernization", "semantic-evidence", "scip.json"), JSON.stringify({
    revision,
    metadata: { toolInfo: { name: "test-indexer" } },
    documents: [{
      relativePath: "src/index.ts",
      occurrences: [
        { symbol: "local entry().", symbolRoles: 1, range: [0, 0, 5] },
        { symbol: "scip-typescript npm app 1.0.0 src/index.ts/helper().", symbolRoles: 1, range: [3, 0, 6] },
        { symbol: "scip-typescript npm app 1.0.0 src/index.ts/helper().", range: [1, 20, 26] },
      ],
    }],
  }));
  return root;
}

test("SCIP revision 匹配时 covered-file 内较弱的语法调用关系被抑制", async () => {
  const currentRevision = "abcdef0123456789abcdef0123456789abcdef01";
  const root = await createRepository(currentRevision);
  try {
    const snapshot = await scanRepository(root);
    const graph = await buildSemanticGraph(root, snapshot, ast,
      ".legacy-modernization/semantic-evidence", { repositoryRevision: currentRevision });
    const coverage = graph.coverage.externalEvidence["scip.json"];
    assert.equal(coverage?.revisionStatus, "matched");
    assert.equal(coverage?.authoritativeFiles, 1);
    assert.equal(coverage?.suppressedInferredEdges, 1);
    assert.ok(graph.edges.some((edge) => edge.evidence.kind === "compiler" && edge.type === "calls"));
    assert.ok(!graph.edges.some((edge) => edge.evidence.kind === "tree-sitter-syntax" &&
      edge.evidence.path === "src/index.ts" && edge.type === "references"));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("SCIP revision 不匹配时拒绝索引关系且不启用 authority", async () => {
  const root = await createRepository("1111111");
  try {
    const snapshot = await scanRepository(root);
    const graph = await buildSemanticGraph(root, snapshot, ast,
      ".legacy-modernization/semantic-evidence", { repositoryRevision: "abcdef0123456789abcdef0123456789abcdef01" });
    const coverage = graph.coverage.externalEvidence["scip.json"];
    assert.equal(coverage?.revisionStatus, "mismatch");
    assert.equal(coverage?.edges, 0);
    assert.ok(graph.unresolved.some((item) => item.category === "scip-stale-revision"));
    assert.ok(graph.edges.some((edge) => edge.evidence.kind === "tree-sitter-syntax" &&
      edge.evidence.path === "src/index.ts"));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("SCIP revision 缺失时保留附加证据，但不提升为文件权威", async () => {
  assert.equal(scipRevisionMatches(undefined, "abcdef0123456789abcdef0123456789abcdef01"), false);
  assert.equal(scipRevisionMatches("abcdef0", "abcdef0123456789abcdef0123456789abcdef01"), false);
  assert.equal(scipRevisionMatches("abcdef0123456789abcdef0123456789abcdef01", "abcdef0123456789abcdef0123456789abcdef01"), true);
  assert.equal(scipRevisionMatches("a".repeat(64), "a".repeat(64)), true);
  assert.equal(scipRevisionMatches("not-a-commit", "abcdef0123456789abcdef0123456789abcdef01"), false);

  const root = await createRepository("");
  try {
    const snapshot = await scanRepository(root);
    const graph = await buildSemanticGraph(root, snapshot, ast,
      ".legacy-modernization/semantic-evidence", { repositoryRevision: "abcdef0123456789abcdef0123456789abcdef01" });
    const coverage = graph.coverage.externalEvidence["scip.json"];
    assert.equal(coverage?.revisionStatus, "index-missing");
    assert.ok((coverage?.edges ?? 0) > 0);
    assert.equal(coverage?.authoritativeFiles, undefined);
    assert.ok(graph.edges.some((edge) => edge.evidence.kind === "tree-sitter-syntax"));
    assert.ok(graph.unresolved.some((item) => item.category === "scip-revision-unverified"));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});


test("没有 SCIP 文件时保留原始静态关系且不构造外部索引权威", async () => {
  const root = await mkdtemp(join(tmpdir(), "legacy-scip-absent-"));
  try {
    await mkdir(join(root, "src"), { recursive: true });
    await writeFile(join(root, "src", "index.ts"), "function entry() { helper(); }\nfunction helper() {}\n");
    const snapshot = await scanRepository(root);
    const graph = await buildSemanticGraph(root, snapshot, ast,
      ".legacy-modernization/semantic-evidence", {
        repositoryRevision: "abcdef0123456789abcdef0123456789abcdef01",
      });
    assert.equal(graph.coverage.externalEvidence["scip.json"]?.loaded, false);
    assert.ok(graph.edges.some((edge) => edge.evidence.kind === "tree-sitter-syntax" &&
      edge.evidence.path === "src/index.ts"));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
