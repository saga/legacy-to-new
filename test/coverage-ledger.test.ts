import assert from "node:assert/strict";
import test from "node:test";
import { buildCoverageLedger } from "../src/discovery/coverage-ledger.js";
import type { AstSnapshot } from "../src/discovery/ast.js";
import type { EntityGraph } from "../src/discovery/entity-graph.js";
import { buildCodeEvidenceGraph } from "../src/discovery/evidence-graph.js";
import type { SemanticGraph } from "../src/semantic/graph.js";
import type { DiscoverySnapshot } from "../src/discovery/scanner.js";

const snapshot: DiscoverySnapshot = {
  schemaVersion: 1,
  root: "/workspace/sample",
  capturedAt: "2026-12-21T00:00:00.000Z",
  totalFiles: 4,
  truncated: false,
  languageCounts: { TypeScript: 2, JCL: 1, Markdown: 1 },
  buildSystems: [],
  manifests: [],
  entryPoints: [],
  files: [
    { path: "src/main.ts", extension: ".ts", language: "TypeScript", sizeBytes: 100, modifiedAtMs: 1 },
    { path: "src/broken.ts", extension: ".ts", language: "TypeScript", sizeBytes: 80, modifiedAtMs: 1 },
    { path: "job/main.jcl", extension: ".jcl", language: "JCL", sizeBytes: 40, modifiedAtMs: 1 },
    { path: "README.md", extension: ".md", language: "Markdown", sizeBytes: 20, modifiedAtMs: 1 },
  ],
  directories: [],
  exclusions: {
    excludedFiles: 0, excludedDirectories: 0, oversizedFiles: 0, symlinks: 0,
    byReason: {}, samples: [],
  },
  truncationReasons: [],
};

const ast: AstSnapshot = {
  schemaVersion: 1,
  generatedAt: "2026-12-21T00:00:00.000Z",
  generator: "tree-sitter-wasm",
  candidateFiles: 2,
  analyzedFiles: 2,
  parsedFiles: 1,
  truncated: false,
  parserCounts: { typescript: 2 },
  unsupportedExtensions: [".jcl"],
  coverage: {
    status: "partial",
    discoveredSourceFiles: 3,
    supportedSourceFiles: 2,
    analyzedFiles: 2,
    parsedFiles: 1,
    unsupportedFiles: 1,
    unsupportedByExtension: { ".jcl": 1 },
    syntaxErrorFiles: 1,
    parserErrorFiles: 0,
    truncatedFiles: 0,
  },
  files: [
    { path: "src/main.ts", parser: "tree-sitter", language: "typescript",
      status: "parsed", symbols: [], imports: [], calls: [], diagnostics: [] },
    { path: "src/broken.ts", parser: "tree-sitter", language: "typescript",
      status: "syntax_error", symbols: [], imports: [], calls: [], diagnostics: ["syntax error"] },
  ],
};

const entities: EntityGraph = {
  schemaVersion: 1,
  generatedAt: "2026-12-21T00:00:00.000Z",
  generator: "deterministic-ast-entity-graph",
  entities: [
    { id: "f1", type: "file", name: "src/main.ts", aliases: [], description: "source",
      source: { path: "src/main.ts", parser: "file-inventory" },
      provenance: { method: "manifest", confidence: "high" } },
    { id: "s1", type: "symbol", name: "run", aliases: [], description: "function",
      source: { path: "src/main.ts", startLine: 1, endLine: 2, parser: "tree-sitter" },
      provenance: { method: "ast", confidence: "high" } },
    { id: "missing", type: "external_reference", name: "./missing", aliases: [],
      description: "Unresolved relative import; requires resolution.",
      provenance: { method: "import-resolution", confidence: "medium" } },
  ],
  relations: [
    { id: "r1", source: "f1", target: "s1", type: "contains",
      evidence: { path: "src/main.ts", line: 1, resolution: "resolved" }, confidence: "high" },
    { id: "r2", source: "f1", target: "missing", type: "depends_on",
      evidence: { path: "src/main.ts", line: 2, resolution: "unresolved" }, confidence: "low" },
  ],
  aliasIndex: {},
  stats: { entities: 3, relations: 2, files: 1, symbols: 1, unresolvedImports: 1 },
};

test("coverage ledger records per-file parser states and unresolved graph relations", () => {
  const codeEvidenceGraph = buildCodeEvidenceGraph(entities);
  const ledger = buildCoverageLedger(snapshot, ast, codeEvidenceGraph);
  assert.equal(ledger.inventory.totalFiles, 4);
  assert.equal(ledger.inventory.fileRoles.counts.source, 2);
  assert.equal(ledger.inventory.fileRoles.counts["legacy-artifact"], 1);
  assert.equal(ledger.inventory.fileRoles.counts.resource, 1);
  assert.equal(ledger.inventory.fileRoles.recommendedExclusions.length, 0);
  assert.equal(ledger.ast.parsedFiles, 1);
  assert.equal(ledger.ast.syntaxErrorFiles, 1);
  assert.equal(ledger.ast.notAnalyzedFiles, 0);
  assert.equal(ledger.ast.notAstSourceFiles, 1);
  assert.equal(ledger.ast.unparsedSourceFiles.files, 1);
  assert.equal(ledger.ast.fileStatuses.find((file) => file.path === "src/broken.ts")?.status, "syntax_error");
  assert.equal(ledger.ast.fileStatuses.find((file) => file.path === "job/main.jcl")?.status, "unparsed_source");
  assert.equal(ledger.ast.fileStatuses.find((file) => file.path === "README.md")?.status, "not_ast_source");
  assert.equal(ledger.ast.byLanguage.JCL?.unparsedSource, 1);
  assert.equal(ledger.ast.byLanguage.Markdown?.notAstSource, 1);
  assert.equal(ledger.codeEvidenceGraph.byResolution.unresolved, 1);
  assert.ok(ledger.gaps.some((gap) => gap.code === "RELATIONS_UNRESOLVED_OR_AMBIGUOUS"));
  assert.equal(ledger.sourceInventoryDigest.length, 64);
});


test("Coverage Ledger 从统一图 semantic 区域读取外部证据覆盖和 unresolved gap", () => {
  const semantic: SemanticGraph = {
    schemaVersion: 1,
    generatedAt: "2026-12-21T00:00:00.000Z",
    generator: "semantic-evidence-layer",
    repository: { id: "repo", name: "sample", root: "/workspace/sample" },
    nodes: [
      { id: "sf", kind: "file", name: "src/main.ts", repositoryId: "repo", source: { path: "src/main.ts" } },
      { id: "st", kind: "table", name: "LEDGER", repositoryId: "repo" },
    ],
    edges: [{
      id: "se1", source: "sf", target: "st", type: "reads_data",
      evidence: { kind: "compiler", path: "src/main.ts", line: 3, resolution: "resolved" },
      confidence: "high",
    }],
    unresolved: [{
      category: "external-reference", source: "sf", detail: "A referenced service was not indexed.",
      path: "src/main.ts", line: 4, resolution: "unresolved", confidence: "low",
      resolver: { id: "compiler-index", version: "1", strategy: "symbol-table" },
    }],
    coverage: {
      inventoryFiles: 4, inspectedFiles: 2, skippedOversizeFiles: 0, inventoryTruncated: false,
      externalEvidence: { compiler: { loaded: true, edges: 1, files: 1 } },
      runtimeSpans: 0, compilerLspEdges: 1, evidenceCounts: { compiler: 1 },
    },
    platforms: [],
    cobolFindings: [],
    stats: {
      nodes: 2, edges: 1,
      nodesByKind: { file: 1, table: 1 },
      edgesByType: { reads_data: 1 },
      edgesByEvidence: { compiler: 1 },
    },
  };
  const graph = buildCodeEvidenceGraph(entities, semantic);
  const ledger = buildCoverageLedger(snapshot, ast, graph);
  assert.equal(ledger.codeEvidenceGraph.nodes, graph.nodes.length);
  assert.equal(ledger.codeEvidenceGraph.relations, graph.edges.length);
  assert.equal(ledger.semantic?.nodes, 2);
  assert.equal(ledger.semantic?.edges, 1);
  assert.equal(ledger.semantic?.unresolved, 1);
  assert.equal(ledger.semantic?.compilerLspEdges, 1);
  assert.equal(ledger.semantic?.runtimeSpans, 0);
  assert.equal(ledger.semantic?.byEvidence.compiler, 1);
  assert.equal(ledger.semantic?.byRelationType.reads_data, 1);
  assert.equal(ledger.semantic?.externalEvidence.compiler?.loaded, true);
  assert.ok(ledger.gaps.some((gap) => gap.code === "SEMANTIC_EVIDENCE_UNRESOLVED" && gap.count === 1));
});


test("合并边存在 resolved 与 unresolved 来源时，Coverage 保守地报告 unresolved", () => {
  const multiSource = {
    ...entities,
    relations: [
      ...entities.relations,
      {
        id: "r2-resolved",
        source: "f1",
        target: "missing",
        type: "depends_on" as const,
        evidence: { path: "src/main.ts", line: 2, resolution: "resolved" as const },
        confidence: "high" as const,
      },
    ],
    stats: { ...entities.stats, relations: entities.relations.length + 1 },
  };
  const graph = buildCodeEvidenceGraph(multiSource);
  const mergedEdge = graph.edges.find((edge) => edge.type === "depends_on");
  assert.ok(mergedEdge);
  assert.ok(mergedEdge.provenance.some((item) => item.resolution === "resolved"));
  assert.ok(mergedEdge.provenance.some((item) => item.resolution === "unresolved"));

  const ledger = buildCoverageLedger(snapshot, ast, graph);
  assert.equal(ledger.codeEvidenceGraph.byResolution.unresolved, 1);
  assert.equal(ledger.codeEvidenceGraph.byResolution.resolved ?? 0, 1);
  assert.ok(ledger.gaps.some((gap) => gap.code === "RELATIONS_UNRESOLVED_OR_AMBIGUOUS" && gap.count === 1));
});
