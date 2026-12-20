import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { buildCodeEvidenceGraph } from "../src/discovery/evidence-graph.js";
import { buildSemanticAnalysisQueue } from "../src/discovery/semantic-queue.js";
import type { EntityGraph } from "../src/discovery/entity-graph.js";

test("semantic queue emits bounded call evidence packets and redacts source secrets", async () => {
  const root = await mkdtemp(join(tmpdir(), "legacy-semantic-queue-"));
  try {
    await mkdir(join(root, "src"), { recursive: true });
    await writeFile(join(root, "src", "main.ts"), [
      'const accessToken = "secret-value";',
      "export function run() { return unresolvedEntry(); }",
      "",
    ].join("\n"));
    const entities: EntityGraph = {
      schemaVersion: 1, generatedAt: "2026-01-01T00:00:00.000Z",
      generator: "deterministic-ast-entity-graph",
      entities: [
        { id: "f", type: "file", name: "src/main.ts", aliases: [], description: "source",
          source: { path: "src/main.ts", parser: "file-inventory" },
          provenance: { method: "manifest", confidence: "high" } },
        { id: "s", type: "symbol", name: "run", aliases: [], description: "function",
          source: { path: "src/main.ts", startLine: 2, endLine: 2, parser: "tree-sitter" },
          provenance: { method: "ast", confidence: "high" } },
        { id: "x", type: "external_reference", name: "unresolvedEntry", aliases: [],
          description: "Syntactic call target.",
          provenance: { method: "ast", confidence: "medium" } },
      ],
      relations: [{ id: "r", source: "s", target: "x", type: "calls",
        evidence: { path: "src/main.ts", line: 2 }, confidence: "medium" }],
      aliasIndex: {}, stats: { entities: 3, relations: 1, files: 1, symbols: 1, unresolvedImports: 0 },
    };
    const graph = buildCodeEvidenceGraph(entities);
    const queue = await buildSemanticAnalysisQueue(root, graph);
    assert.equal(queue.coverage.byKind["unresolved-call"], 1);
    assert.equal(queue.coverage.emittedCount, 1);
    assert.equal(queue.packets[0]?.sourceExcerpts.length, 1);
    assert.match(queue.packets[0]?.sourceExcerpts[0]?.content ?? "", /\\[已遮蔽\\]/);
    assert.doesNotMatch(queue.packets[0]?.sourceExcerpts[0]?.content ?? "", /secret-value/);
    assert.ok(queue.packets[0]!.estimatedInputTokens > 0);
    assert.equal(queue.coverage.tokenEstimateMethod, "characters-divided-by-four");
  } finally { await rm(root, { recursive: true, force: true }); }
});
