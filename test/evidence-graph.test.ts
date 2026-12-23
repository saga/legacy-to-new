import assert from "node:assert/strict";
import test from "node:test";
import { buildCodeEvidenceGraph, queryCodeEvidenceGraph } from "../src/discovery/evidence-graph.js";
import type { EntityGraph } from "../src/discovery/entity-graph.js";
import type { SemanticGraph } from "../src/semantic/graph.js";

const entities: EntityGraph = {
  schemaVersion: 1, generatedAt: "2026-01-01T00:00:00.000Z", generator: "deterministic-ast-entity-graph",
  entities: [
    { id: "f1", type: "file", name: "src/main.ts", aliases: [], description: "source",
      source: { path: "src/main.ts", parser: "file-inventory" }, provenance: { method: "manifest", confidence: "high" } },
    { id: "s1", type: "symbol", name: "main", aliases: [], description: "function",
      source: { path: "src/main.ts", startLine: 1, endLine: 3, parser: "tree-sitter" }, provenance: { method: "ast", confidence: "high" } },
    { id: "s2", type: "symbol", name: "calculate", aliases: [], description: "function",
      source: { path: "src/math.ts", startLine: 2, endLine: 4, parser: "tree-sitter" }, provenance: { method: "ast", confidence: "high" } },
  ],
  relations: [
    { id: "r1", source: "f1", target: "s1", type: "contains", evidence: { path: "src/main.ts", line: 1 }, confidence: "high" },
    { id: "r2", source: "s1", target: "s2", type: "calls", evidence: { path: "src/main.ts", line: 2, resolution: "resolved" }, confidence: "high" },
  ],
  aliasIndex: {}, stats: { entities: 3, relations: 2, files: 1, symbols: 2, unresolvedImports: 0 },
};
const semantic: SemanticGraph = {
  schemaVersion: 1, generatedAt: "2026-01-01T00:00:00.000Z", generator: "semantic-evidence-layer",
  repository: { id: "repo", name: "demo", root: "/demo" },
  nodes: [
    { id: "sf", kind: "file", name: "src/main.ts", repositoryId: "repo", source: { path: "src/main.ts" } },
    { id: "st", kind: "table", name: "LEDGER", repositoryId: "repo" },
  ],
  edges: [{
    id: "se1", source: "sf", target: "st", type: "reads_data",
    evidence: { kind: "static-pattern", path: "src/main.ts", line: 3 }, confidence: "medium",
  }],
  unresolved: [{ category: "ambiguous-call", source: "sf", detail: "Compiler could not bind this call.",
    path: "src/main.ts", line: 5, resolution: "ambiguous", confidence: "low",
    resolver: { id: "clang", version: "1", strategy: "symbol-binding" }, candidateTargets: ["st"] }],
  coverage: { inventoryFiles: 1, inspectedFiles: 1, skippedOversizeFiles: 0,
    inventoryTruncated: false, externalEvidence: {}, runtimeSpans: 0, compilerLspEdges: 0, evidenceCounts: {} },
  platforms: [{ id: "native-cpp", name: "原生 C / C++ 平台", confidence: "candidate", signals: ["C++"], sourceFiles: ["src/main.ts"] }],
  cobolFindings: [{ id: "finding-1", program: "PAYROLL", kind: "business-action", name: "CALCULATE-TAX",
    detail: "候选业务动作", source: { path: "PAYROLL.cbl", line: 12 }, confidence: "medium", reviewStatus: "candidate" }],
  stats: { nodes: 2, edges: 1, nodesByKind: {}, edgesByType: {}, edgesByEvidence: {} },
};

test("unified evidence graph merges duplicate file identities and preserves evidence provenance", () => {
  const graph = buildCodeEvidenceGraph(entities, semantic);
  assert.equal(graph.coverage.mergedNodes, 4);
  const file = graph.nodes.find((node) => node.kind === "file" && node.name === "src/main.ts");
  assert.ok(file);
  assert.equal(file.provenance.length, 2);
  const call = graph.edges.find((edge) => edge.type === "calls");
  assert.equal(call?.provenance[0]?.resolution, "resolved");
  assert.equal(call?.provenance[0]?.evidenceClass, "RESOLVED");
  const dataEdge = graph.edges.find((edge) => edge.type === "reads_data");
  assert.equal(dataEdge?.provenance[0]?.evidenceClass, "INFERRED");
});

test("evidence graph query traverses indexed neighbors and filters relation types", () => {
  const graph = buildCodeEvidenceGraph(entities, semantic);
  const main = graph.nodes.find((node) => node.kind === "symbol" && node.name === "main");
  assert.ok(main);
  const result = queryCodeEvidenceGraph(graph, { nodeId: main.id, direction: "outgoing", maxDepth: 1, relationTypes: ["calls"] });
  assert.equal(result.nodes.length, 2);
  assert.equal(result.edges.length, 1);
  assert.equal(result.edges[0]?.type, "calls");
});


test("evidence graph finds shortest bounded paths deterministically", async () => {
  const { findCodeEvidencePaths, findCodeEvidencePathsDetailed } = await import("../src/discovery/evidence-graph.js");
  const graph = buildCodeEvidenceGraph(entities, semantic);
  const main = graph.nodes.find((node) => node.kind === "symbol" && node.name === "main");
  const calculate = graph.nodes.find((node) => node.kind === "symbol" && node.name === "calculate");
  assert.ok(main && calculate);
  const paths = findCodeEvidencePaths(graph, { fromNodeId: main.id, toNodeId: calculate.id, direction: "outgoing", maxDepth: 2 });
  assert.equal(paths.length, 1);
  assert.deepEqual(paths[0]?.nodeIds, [main.id, calculate.id]);
  assert.equal(findCodeEvidencePaths(graph, { fromNodeId: calculate.id, toNodeId: main.id, direction: "outgoing", maxDepth: 2 }).length, 0);
  assert.equal(findCodeEvidencePaths(graph, { fromNodeId: main.id, toNodeId: calculate.id, direction: "outgoing", maxDepth: 0 }).length, 0);
  const limited = findCodeEvidencePathsDetailed(graph, {
    fromNodeId: main.id, toNodeId: calculate.id, direction: "outgoing",
    maxDepth: 2, maxVisitedNodes: 1,
  });
  assert.equal(limited.truncated, true);
  assert.equal(limited.paths.length, 0);
});

test("evidence graph impact query returns incoming dependencies with depth", async () => {
  const { getCodeEvidenceImpact } = await import("../src/discovery/evidence-graph.js");
  const graph = buildCodeEvidenceGraph(entities, semantic);
  const calculate = graph.nodes.find((node) => node.kind === "symbol" && node.name === "calculate");
  assert.ok(calculate);
  const impact = getCodeEvidenceImpact(graph, calculate.id, { maxDepth: 2 });
  assert.ok(impact.nodes.some((node) => node.name === "main"));
  assert.ok(impact.edges.some((edge) => edge.type === "calls"));
});

test("unknown semantic node and relation kinds are preserved as unknown", () => {
  const extended = {
    ...semantic,
    nodes: [...semantic.nodes, { id: "u1", kind: "future-language-construct", name: "CUSTOM", repositoryId: "repo" }],
    edges: [...semantic.edges, { id: "u2", source: "u1", target: "st", type: "future-relation", evidence: { kind: "static-pattern" as const }, confidence: "low" as const }],
  } as SemanticGraph;
  const graph = buildCodeEvidenceGraph(entities, extended);
  assert.ok(graph.nodes.some((node) => node.kind === "unknown" && node.name === "CUSTOM"));
  assert.ok(graph.edges.some((edge) => edge.type === "unknown"));
});

test("unresolved dependency evidence is never labeled RESOLVED", () => {
  const unresolvedGraph: EntityGraph = {
    ...entities,
    entities: [...entities.entities, {
      id: "missing", type: "external_reference", name: "../missing",
      aliases: [], description: "Unresolved relative import; requires resolution.",
      provenance: { method: "import-resolution", confidence: "medium" },
    }],
    relations: [...entities.relations, {
      id: "r3", source: "f1", target: "missing", type: "depends_on",
      evidence: { path: "src/main.ts", line: 4, resolution: "unresolved" }, confidence: "low",
    }],
    stats: { ...entities.stats, entities: 4, relations: 3, unresolvedImports: 1 },
  };
  const graph = buildCodeEvidenceGraph(unresolvedGraph);
  const unresolvedNode = graph.nodes.find((node) => node.name === "../missing");
  const unresolvedEdge = graph.edges.find((edge) => edge.type === "depends_on");
  assert.equal(unresolvedNode?.provenance[0]?.evidenceClass, "UNKNOWN");
  assert.equal(unresolvedNode?.provenance[0]?.resolution, "unresolved");
  assert.equal(unresolvedEdge?.provenance[0]?.evidenceClass, "UNKNOWN");
  assert.equal(unresolvedEdge?.provenance[0]?.resolution, "unresolved");
});


test("ambiguous call evidence retains candidate symbols for low-cost semantic review", () => {
  const ambiguous: EntityGraph = {
    ...entities,
    entities: [...entities.entities, {
      id: "external-call", type: "external_reference", name: "calculate",
      aliases: [], description: "Syntactic call target.",
      provenance: { method: "ast", confidence: "medium" },
    }],
    relations: [...entities.relations, {
      id: "ambiguous-call", source: "s1", target: "external-call", type: "calls",
      evidence: {
        path: "src/main.ts", line: 2, resolution: "ambiguous",
        candidateTargetIds: ["s1", "s2"], detail: "Two possible symbols.",
      },
      confidence: "low",
    }],
    stats: { ...entities.stats, entities: entities.entities.length + 1, relations: entities.relations.length + 1 },
  };
  const graph = buildCodeEvidenceGraph(ambiguous);
  const edge = graph.edges.find((item) => item.provenance.some((itemProvenance) => itemProvenance.resolution === "ambiguous"));
  assert.ok(edge);
  assert.deepEqual(edge.candidateTargetIds, [graph.nodes.find((node) => node.name === "main")?.id, graph.nodes.find((node) => node.kind === "symbol" && node.name === "calculate")?.id].sort());
});

test("evidence graph indexes safely preserve prototype-like symbol names", () => {
  const extended: EntityGraph = {
    ...entities,
    entities: [...entities.entities, {
      id: "proto", type: "symbol", name: "__proto__", aliases: ["constructor"],
      description: "valid source identifier", source: { path: "src/proto.ts", parser: "tree-sitter" },
      provenance: { method: "ast", confidence: "high" },
    }],
    stats: { ...entities.stats, entities: entities.entities.length + 1 },
  };
  const graph = buildCodeEvidenceGraph(extended);
  assert.equal(graph.indexes.byName["__proto__"]?.length, 1);
  assert.equal(graph.indexes.byName.constructor?.length, 1);
});

test("missing COBOL copybook references remain UNKNOWN in the unified graph", () => {
  const copybookGraph: EntityGraph = {
    ...entities,
    entities: [...entities.entities, {
      id: "copybook-missing", type: "external_reference", name: "ACCT-REC",
      aliases: [], description: "COBOL COPY target is not present in the scanned Copybook inventory.",
      provenance: { method: "import-resolution", confidence: "medium" },
    }],
    stats: { ...entities.stats, entities: entities.entities.length + 1 },
  };
  const graph = buildCodeEvidenceGraph(copybookGraph);
  const node = graph.nodes.find((item) => item.name === "ACCT-REC");
  assert.equal(node?.provenance[0]?.evidenceClass, "UNKNOWN");
  assert.equal(node?.provenance[0]?.resolution, "unresolved");
});


test("Evidence Graph 保留模块导出、导入绑定和 resolver 证据", () => {
  const binding = {
    kind: "named" as const,
    importedName: "publicRun",
    localName: "run",
    exportedName: "publicRun",
    targetResolution: "export" as const,
    memberPath: ["api"],
  };
  const exported = { localName: "runImpl", exportedName: "publicRun", kind: "named" as const, line: 7 };
  const resolver = { id: "module-binding-resolver", version: "2", strategy: "explicit-export-table" };
  const extendedEntities: EntityGraph = {
    ...entities,
    entities: [...entities.entities, {
      id: "module-file", type: "file", name: "src/lib.ts", aliases: [], description: "public module",
      source: { path: "src/lib.ts", parser: "tree-sitter" },
      provenance: { method: "ast", confidence: "high" },
      moduleExports: [exported],
      moduleExportPolicy: "public",
    }],
    relations: [...entities.relations, {
      id: "module-import", source: "f1", target: "module-file", type: "imports",
      evidence: {
        path: "src/main.ts", line: 4, resolution: "resolved",
        moduleBindings: [binding], moduleKind: "typescript", resolver,
      },
      confidence: "high",
    }],
    stats: { ...entities.stats, entities: entities.stats.entities + 1, relations: entities.stats.relations + 1 },
  };
  const semanticTarget = {
    id: "semantic-target", kind: "symbol" as const, name: "target", repositoryId: "repo",
    source: { path: "src/target.ts", line: 1 },
  };
  const extendedSemantic: SemanticGraph = {
    ...semantic,
    nodes: [...semantic.nodes, semanticTarget],
    edges: [...semantic.edges, {
      id: "unresolved-compiler-call", source: "sf", target: "semantic-target", type: "calls",
      evidence: { kind: "compiler", resolution: "unresolved", resolver, candidateTargets: ["semantic-target"] },
      confidence: "low",
    }],
  };

  const graph = buildCodeEvidenceGraph(extendedEntities, extendedSemantic);
  const moduleNode = graph.nodes.find((node) => node.name === "src/lib.ts");
  assert.deepEqual(moduleNode?.moduleExports, [exported]);
  assert.equal(moduleNode?.moduleExportPolicy, "public");

  const importEdge = graph.edges.find((edge) => edge.provenance.some((item) => item.moduleKind === "typescript"));
  assert.ok(importEdge);
  assert.deepEqual(importEdge.provenance[0]?.moduleBindings, [binding]);
  assert.equal(importEdge.provenance[0]?.moduleKind, "typescript");
  assert.deepEqual(importEdge.provenance[0]?.resolver, resolver);

  const compilerEdge = graph.edges.find((edge) => edge.provenance.some((item) => item.parserOrProducer === "compiler"));
  assert.ok(compilerEdge);
  const compilerProvenance = compilerEdge.provenance.find((item) => item.parserOrProducer === "compiler");
  assert.equal(compilerProvenance?.resolution, "unresolved");
  assert.equal(compilerProvenance?.evidenceClass, "UNKNOWN");
  assert.deepEqual(compilerProvenance?.resolver, resolver);
  const targetNode = graph.nodes.find((node) => node.name === "target");
  assert.ok(targetNode);
  assert.deepEqual(compilerEdge.candidateTargetIds, [targetNode.id]);
});


test("相同文件路径和逻辑名称在不同仓库中保持独立节点", () => {
  const otherRepository: SemanticGraph = {
    ...semantic,
    nodes: [...semantic.nodes,
      { id: "other-file", kind: "file", name: "src/main.ts", repositoryId: "other-repo", source: { path: "src/main.ts" } },
      { id: "other-ledger", kind: "table", name: "LEDGER", repositoryId: "other-repo" },
    ],
  };
  const graph = buildCodeEvidenceGraph(entities, otherRepository);
  const files = graph.nodes.filter((node) => node.kind === "file" && node.name === "src/main.ts");
  const ledgers = graph.nodes.filter((node) => node.kind === "table" && node.name === "LEDGER");
  assert.equal(files.length, 2);
  assert.equal(ledgers.length, 2);
  assert.deepEqual(files.map((node) => node.repositoryId).sort(), ["other-repo", "repo"]);
  assert.deepEqual(ledgers.map((node) => node.repositoryId).sort(), ["other-repo", "repo"]);
});


test("统一证据图完整保留 SemanticGraph 的未解析项、平台、COBOL 候选和覆盖元数据", () => {
  const graph = buildCodeEvidenceGraph(entities, semantic);
  assert.ok(graph.semantic);
  assert.equal(graph.semantic.repository.id, "repo");
  assert.equal(graph.semantic.generatedAt, semantic.generatedAt);
  assert.deepEqual(graph.semantic.coverage, semantic.coverage);
  assert.deepEqual(graph.semantic.stats, semantic.stats);
  assert.deepEqual(graph.semantic.platforms, semantic.platforms);
  assert.deepEqual(graph.semantic.cobolFindings, semantic.cobolFindings);
  assert.equal(graph.semantic.unresolved.length, 1);
  const unresolved = graph.semantic.unresolved[0];
  assert.equal(unresolved?.resolution, "ambiguous");
  assert.equal(unresolved?.sourceNodeId, graph.nodes.find((node) => node.name === "src/main.ts")?.id);
  assert.deepEqual(unresolved?.candidateNodeIds, [graph.nodes.find((node) => node.name === "LEDGER")?.id]);
  assert.equal(graph.coverage.semanticUnresolved, 1);
  assert.equal(graph.coverage.semanticPlatforms, 1);
  assert.equal(graph.coverage.semanticCobolFindings, 1);
});

test("统一图节点来源保留 EntityGraph 的 AST/manifest/import-resolution 方法", () => {
  const graph = buildCodeEvidenceGraph(entities);
  const sourceNode = graph.nodes.find((node) => node.name === "src/main.ts");
  assert.ok(sourceNode);
  assert.equal(sourceNode.provenance[0]?.originMethod, "manifest");
});


test("SemanticGraph 单行定位不得覆盖 EntityGraph 的完整 AST 源码范围", () => {
  const graph = buildCodeEvidenceGraph(entities, {
    ...semantic,
    nodes: [...semantic.nodes, {
      id: "semantic-main",
      kind: "symbol",
      name: "main",
      repositoryId: "repo",
      source: { path: "src/main.ts", line: 2 },
    }],
  });
  const main = graph.nodes.find((node) => node.kind === "symbol" && node.name === "main");
  assert.ok(main);
  assert.deepEqual(main.source, { path: "src/main.ts", line: 1, endLine: 3 });
});

test("统一图 provenance 保留 EntityGraph 与 SemanticGraph 的原始记录 ID", () => {
  const graph = buildCodeEvidenceGraph(entities, semantic);
  const entityFile = graph.nodes.find((node) => node.kind === "file" && node.name === "src/main.ts");
  const semanticLedger = graph.nodes.find((node) => node.kind === "table" && node.name === "LEDGER");
  assert.ok(entityFile);
  assert.ok(semanticLedger);
  assert.ok(entityFile.provenance.some((item) => item.source === "entity-graph" && item.sourceRecordId === "f1"));
  assert.ok(semanticLedger.provenance.some((item) => item.source === "semantic-graph" && item.sourceRecordId === "st"));
  const entityCall = graph.edges.find((edge) => edge.type === "calls");
  const semanticRead = graph.edges.find((edge) => edge.type === "reads_data");
  assert.ok(entityCall?.provenance.some((item) => item.source === "entity-graph" && item.sourceRecordId === "r2"));
  assert.ok(semanticRead?.provenance.some((item) => item.source === "semantic-graph" && item.sourceRecordId === "se1"));
});


test("固定图夹具的统一关系图构建结果稳定且覆盖统计可复现", () => {
  const first = buildCodeEvidenceGraph(entities, semantic);
  const second = buildCodeEvidenceGraph(entities, semantic);
  assert.deepEqual(first, second);
  assert.deepEqual(first.coverage, {
    entityGraphNodes: 3,
    entityGraphEdges: 2,
    semanticGraphNodes: 2,
    semanticGraphEdges: 1,
    semanticUnresolved: 1,
    semanticPlatforms: 1,
    semanticCobolFindings: 1,
    mergedNodes: 4,
    mergedEdges: 3,
    unresolvedEdges: 0,
    syntacticEdges: 0,
  });
  assert.deepEqual(first.nodes.map((node) => node.id), [...first.nodes.map((node) => node.id)].sort());
  assert.deepEqual(first.edges.map((edge) => edge.id), [...first.edges.map((edge) => edge.id)].sort());
  assert.equal(first.semantic?.unresolved[0]?.sourceNodeId, first.nodes.find((node) => node.name === "src/main.ts")?.id);
});
