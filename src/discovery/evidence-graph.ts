import { createHash } from "node:crypto";
import type { AstExportBinding, AstModuleBinding, AstModuleExportPolicy } from "./ast.js";
import type { EntityGraph, KnowledgeEntity, KnowledgeRelation } from "./entity-graph.js";
import type { SemanticGraph, SemanticEdge, SemanticNode } from "../semantic/graph.js";
import type { PlatformDetection } from "../platforms/registry.js";

export type EvidenceNodeKind =
  | "repository" | "module" | "file" | "symbol" | "type" | "variable"
  | "package" | "external" | "service" | "table" | "column" | "database"
  | "file_resource" | "queue" | "job" | "program" | "copybook"
  | "screen" | "transaction" | "pcb" | "ims_segment" | "unknown";

export type EvidenceRelationType =
  | "contains" | "defines" | "references" | "calls" | "imports" | "depends_on"
  | "inherits" | "implements" | "reads_data" | "writes_data" | "reads_file"
  | "writes_file" | "publishes" | "subscribes" | "invokes" | "copies"
  | "performs" | "schedules" | "triggers" | "data_flow" | "controls" | "configured_by" | "unknown";

export type EvidenceClass = "EXTRACTED" | "RESOLVED" | "INFERRED" | "RUNTIME_OBSERVED" | "UNKNOWN";
export type EvidenceResolution = "resolved" | "syntactic" | "inferred" | "observed" | "ambiguous" | "unresolved";

export interface EvidenceProvenance {
  source: "entity-graph" | "semantic-graph";
  sourceRecordId?: string;
  evidenceClass: EvidenceClass;
  parserOrProducer: string;
  path?: string;
  line?: number;
  endLine?: number;
  artifact?: string;
  revision?: string;
  detail?: string;
  resolver?: { id: string; version: string; strategy: string };
  moduleBindings?: AstModuleBinding[];
  moduleKind?: string;
  originMethod?: KnowledgeEntity["provenance"]["method"];
  confidence: "high" | "medium" | "low";
  resolution: EvidenceResolution;
}

export interface CodeEvidenceNode {
  id: string;
  repositoryId?: string;
  kind: EvidenceNodeKind;
  name: string;
  aliases: string[];
  source?: { path: string; line?: number; endLine?: number };
  attributes?: Record<string, string | number | boolean>;
  moduleExports?: AstExportBinding[];
  moduleExportPolicy?: AstModuleExportPolicy;
  provenance: EvidenceProvenance[];
}

export interface CodeEvidenceEdge {
  id: string;
  source: string;
  target: string;
  type: EvidenceRelationType;
  candidateTargetIds?: string[];
  provenance: EvidenceProvenance[];
}

export interface CodeEvidenceGraph {
  schemaVersion: 1;
  generator: "legacy-to-new-code-evidence-graph";
  nodes: CodeEvidenceNode[];
  edges: CodeEvidenceEdge[];
  semantic?: {
    schemaVersion: SemanticGraph["schemaVersion"];
    generatedAt: string;
    generator: SemanticGraph["generator"];
    repository: SemanticGraph["repository"];
    coverage: SemanticGraph["coverage"];
    platforms: PlatformDetection[];
    unresolved: Array<SemanticGraph["unresolved"][number] & {
      sourceNodeId?: string;
      candidateNodeIds?: string[];
    }>;
    cobolFindings: SemanticGraph["cobolFindings"];
    stats: SemanticGraph["stats"];
  };
  indexes: {
    byName: Record<string, string[]>;
    byPath: Record<string, string[]>;
    outgoing: Record<string, string[]>;
    incoming: Record<string, string[]>;
    nodePosition: Record<string, number>;
    edgePosition: Record<string, number>;
  };
  coverage: {
    entityGraphNodes: number;
    entityGraphEdges: number;
    semanticGraphNodes: number;
    semanticGraphEdges: number;
    semanticUnresolved: number;
    semanticPlatforms: number;
    semanticCobolFindings: number;
    mergedNodes: number;
    mergedEdges: number;
    unresolvedEdges: number;
    syntacticEdges: number;
  };
}

function hashId(kind: string, value: string): string {
  return kind + "_" + createHash("sha256").update(kind + ":" + value).digest("hex").slice(0, 24);
}
function normalizedName(value: string): string { return value.trim().replace(/\\/g, "/"); }
function mergeSourceLocations(
  current: CodeEvidenceNode["source"] | undefined,
  incoming: CodeEvidenceNode["source"] | undefined,
): CodeEvidenceNode["source"] | undefined {
  if (!current) return incoming;
  if (!incoming) return current;
  return {
    path: current.path || incoming.path,
    ...(current.line !== undefined || incoming.line !== undefined
      ? { line: current.line ?? incoming.line } : {}),
    ...(current.endLine !== undefined || incoming.endLine !== undefined
      ? { endLine: current.endLine ?? incoming.endLine } : {}),
  };
}
function canonicalKind(kind: string): EvidenceNodeKind {
  if (kind === "external_reference" || kind === "external") return "external";
  if (kind === "symbol" || kind === "function") return "symbol";
  if (kind === "module" || kind === "type" || kind === "variable") return kind;
  if (kind === "package") return "package";
  if (kind === "file") return "file";
  if (kind === "repository") return "repository";
  if (["service","table","database","file_resource","queue","job","program","copybook","screen","transaction","pcb","ims_segment"].includes(kind)) {
    return kind as EvidenceNodeKind;
  }
  return "unknown";
}
function nodeKey(kind: EvidenceNodeKind, name: string, path?: string, repositoryId?: string): string {
  const scope = repositoryId ? "repository:" + repositoryId + ":" : "unscoped:";
  if (kind === "file") return scope + "file:" + normalizedName(path ?? name);
  if (kind === "symbol") return scope + "symbol:" + normalizedName(path ?? "") + "#" + normalizedName(name);
  if (kind === "repository") return scope + "repository:" + normalizedName(name);
  const logical = ["table","database","file_resource","queue","job","program","copybook","screen","transaction","pcb","ims_segment"].includes(kind);
  return scope + kind + ":" + (logical ? name.toUpperCase() : normalizedName(name));
}
function relationType(value: string): EvidenceRelationType {
  const aliases: Record<string, EvidenceRelationType> = {
    contains:"contains", imports:"imports", depends_on:"depends_on", calls:"calls",
    references:"references", inherits:"inherits", implements:"implements",
    reads_data:"reads_data", writes_data:"writes_data", reads_file:"reads_file",
    writes_file:"writes_file", publishes:"publishes", subscribes:"subscribes",
    invokes:"invokes", copies:"copies", performs:"performs", schedules:"schedules",
    triggers:"triggers", defines:"defines", data_flow:"data_flow", controls:"controls",
    configured_by:"configured_by", unknown:"unknown",
  };
  return aliases[value] ?? "unknown";
}
function entityProvenance(entity: KnowledgeEntity): EvidenceProvenance {
  const unresolvedReference = entity.type === "external_reference" &&
    entity.provenance.method === "import-resolution";
  return {
    source: "entity-graph",
    sourceRecordId: entity.id,
    evidenceClass: unresolvedReference ? "UNKNOWN" : "EXTRACTED",
    parserOrProducer: entity.source?.parser ?? entity.provenance.method,
    ...(entity.source?.path ? { path: entity.source.path } : {}),
    ...(entity.source?.startLine ? { line: entity.source.startLine } : {}),
    ...(entity.source?.endLine ? { endLine: entity.source.endLine } : {}),
    confidence: unresolvedReference ? "low" : entity.provenance.confidence,
    resolution: unresolvedReference ? "unresolved"
      : entity.provenance.method === "import-resolution" ? "syntactic" : "resolved",
    ...(unresolvedReference ? { detail: entity.description } : {}),
    ...(entity.provenance.method ? { originMethod: entity.provenance.method } : {}),
  };
}
function entityEdgeProvenance(edge: KnowledgeRelation): EvidenceProvenance {
  const resolution = edge.evidence.resolution ?? (edge.type === "calls" ? "syntactic"
    : edge.type === "imports" || edge.type === "contains" ? "resolved" : "syntactic");
  const evidenceClass: EvidenceClass = resolution === "resolved" ? "RESOLVED"
    : resolution === "inferred" ? "INFERRED"
    : resolution === "unresolved" || resolution === "ambiguous" ? "UNKNOWN" : "EXTRACTED";
  const detail = edge.evidence.detail ?? (edge.type === "calls"
    ? "AST call expression; semantic binding status is recorded separately." : undefined);
  return {
    source: "entity-graph", sourceRecordId: edge.id, evidenceClass,
    parserOrProducer: "tree-sitter/entity-graph",
    path: edge.evidence.path,
    ...(edge.evidence.line ? { line: edge.evidence.line } : {}),
    ...(detail ? { detail } : {}),
    ...(edge.evidence.resolver ? { resolver: edge.evidence.resolver } : {}),
    ...(edge.evidence.moduleBindings ? { moduleBindings: edge.evidence.moduleBindings } : {}),
    ...(edge.evidence.moduleKind ? { moduleKind: edge.evidence.moduleKind } : {}),
    confidence: edge.confidence,
    resolution: resolution === "ambiguous" ? "ambiguous" : resolution,
  };
}
function semanticProvenance(edge: SemanticEdge): EvidenceProvenance {
  const kind = edge.evidence.kind;
  const inferredResolution: EvidenceResolution = kind === "runtime" ? "observed"
    : kind === "compiler" || kind === "lsp" ? "resolved"
    : kind === "static-pattern" ? "inferred"
    : edge.type === "calls" ? "syntactic" : "inferred";
  const resolution = edge.evidence.resolution ?? inferredResolution;
  const evidenceClass: EvidenceClass = resolution === "unresolved" || resolution === "ambiguous" ? "UNKNOWN"
    : resolution === "observed" ? "RUNTIME_OBSERVED"
    : resolution === "resolved" ? "RESOLVED"
    : resolution === "inferred" ? "INFERRED"
    : kind === "runtime" ? "RUNTIME_OBSERVED"
    : kind === "compiler" || kind === "lsp" ? "RESOLVED"
    : kind === "static-pattern" ? "INFERRED" : "EXTRACTED";
  return {
    source: "semantic-graph", sourceRecordId: edge.id, evidenceClass, parserOrProducer: kind,
    ...(edge.evidence.path ? { path: edge.evidence.path } : {}),
    ...(edge.evidence.line ? { line: edge.evidence.line } : {}),
    ...(edge.evidence.artifact ? { artifact: edge.evidence.artifact } : {}),
    ...(edge.evidence.revision ? { revision: edge.evidence.revision } : {}),
    ...(edge.evidence.detail ? { detail: edge.evidence.detail } : {}),
    ...(edge.evidence.resolver ? { resolver: edge.evidence.resolver } : {}),
    confidence: edge.confidence, resolution,
  };
}
export function buildCodeEvidenceGraph(entityGraph: EntityGraph, semanticGraph?: SemanticGraph): CodeEvidenceGraph {
  const nodes = new Map<string, CodeEvidenceNode>();
  const edges = new Map<string, CodeEvidenceEdge>();
  const entityIds = new Map<string, string>();
  const semanticIds = new Map<string, string>();

  const addNode = (kind: EvidenceNodeKind, name: string, path: string | undefined,
    provenance: EvidenceProvenance, aliases: string[] = [],
    source?: CodeEvidenceNode["source"], attributes?: CodeEvidenceNode["attributes"],
    moduleMetadata?: Pick<CodeEvidenceNode, "moduleExports" | "moduleExportPolicy" | "repositoryId">): string => {
    const key = nodeKey(kind, name, path, moduleMetadata?.repositoryId);
    const id = hashId("evidence_node", key);
    const previous = nodes.get(id);
    const mergedSource = mergeSourceLocations(previous?.source, source);
    const provenanceList = previous?.provenance ?? [];
    if (!provenanceList.some((item) => JSON.stringify(item) === JSON.stringify(provenance))) provenanceList.push(provenance);
    const moduleExports = [...(previous?.moduleExports ?? [])];
    for (const exported of moduleMetadata?.moduleExports ?? []) {
      if (!moduleExports.some((item) => JSON.stringify(item) === JSON.stringify(exported))) moduleExports.push(exported);
    }
    const moduleExportPolicy = previous?.moduleExportPolicy === undefined
      ? moduleMetadata?.moduleExportPolicy
      : moduleMetadata?.moduleExportPolicy === undefined || previous.moduleExportPolicy === moduleMetadata.moduleExportPolicy
        ? previous.moduleExportPolicy : "unknown";
    nodes.set(id, {
      id,
      ...(moduleMetadata?.repositoryId ? { repositoryId: moduleMetadata.repositoryId } : previous?.repositoryId ? { repositoryId: previous.repositoryId } : {}),
      kind, name: previous?.name ?? name,
      aliases: [...new Set([...(previous?.aliases ?? []), ...aliases])].sort(),
      ...(mergedSource ? { source: mergedSource } : {}),
      ...(attributes ?? previous?.attributes ? { attributes: { ...(previous?.attributes ?? {}), ...(attributes ?? {}) } } : {}),
      ...(moduleExports.length ? { moduleExports } : {}),
      ...(moduleExportPolicy !== undefined ? { moduleExportPolicy } : {}),
      provenance: provenanceList,
    });
    return id;
  };
  const addEdge = (
    source: string, target: string, type: EvidenceRelationType, provenance: EvidenceProvenance,
    candidateTargetIds: string[] = [],
  ): void => {
    const id = hashId("evidence_edge", source + ":" + type + ":" + target);
    const previous = edges.get(id);
    const list = previous?.provenance ?? [];
    if (!list.some((item) => JSON.stringify(item) === JSON.stringify(provenance))) list.push(provenance);
    edges.set(id, {
      id, source, target, type,
      ...(previous?.candidateTargetIds || candidateTargetIds.length
        ? { candidateTargetIds: [...new Set([...(previous?.candidateTargetIds ?? []), ...candidateTargetIds])].sort() }
        : {}),
      provenance: list,
    });
  };

  for (const entity of entityGraph.entities) {
    const kind = canonicalKind(entity.type);
    const id = addNode(kind, entity.name, entity.source?.path, entityProvenance(entity), entity.aliases,
      entity.source ? { path: entity.source.path, ...(entity.source.startLine ? { line: entity.source.startLine } : {}),
        ...(entity.source.endLine ? { endLine: entity.source.endLine } : {}) } : undefined,
      { description: entity.description }, {
        ...(entity.moduleExports ? { moduleExports: entity.moduleExports } : {}),
        ...(entity.moduleExportPolicy ? { moduleExportPolicy: entity.moduleExportPolicy } : {}),
        ...(semanticGraph?.repository.id ? { repositoryId: semanticGraph.repository.id } : {}),
      });
    entityIds.set(entity.id, id);
  }
  for (const edge of entityGraph.relations) {
    const source = entityIds.get(edge.source), target = entityIds.get(edge.target);
    if (source && target) addEdge(source, target, relationType(edge.type), entityEdgeProvenance(edge),
      (edge.evidence.candidateTargetIds ?? []).map((id) => entityIds.get(id)).filter((id): id is string => Boolean(id)));
  }

  if (semanticGraph) {
    for (const node of semanticGraph.nodes) {
      const kind = canonicalKind(node.kind);
      const id = addNode(kind, node.name, node.source?.path, {
        source: "semantic-graph", sourceRecordId: node.id,
        evidenceClass: "EXTRACTED", parserOrProducer: "semantic-evidence-layer",
        ...(node.source?.path ? { path: node.source.path } : {}),
        ...(node.source?.line ? { line: node.source.line } : {}),
        ...(node.source?.endLine ? { endLine: node.source.endLine } : {}),
        confidence: "medium", resolution: "inferred",
      }, [], node.source ? { path: node.source.path, ...(node.source.line ? { line: node.source.line } : {}),
        ...(node.source.endLine ? { endLine: node.source.endLine } : {}) } : undefined, node.attributes, { repositoryId: node.repositoryId });
      semanticIds.set(node.id, id);
    }
    for (const edge of semanticGraph.edges) {
      const source = semanticIds.get(edge.source), target = semanticIds.get(edge.target);
      if (source && target) addEdge(source, target, relationType(edge.type), semanticProvenance(edge),
        (edge.evidence.candidateTargets ?? []).map((id) => semanticIds.get(id)).filter((id): id is string => Boolean(id)));
    }
  }

  const nodeList = [...nodes.values()].sort((a,b)=>a.id.localeCompare(b.id));
  const edgeList = [...edges.values()].sort((a,b)=>a.id.localeCompare(b.id));
  const byName: Record<string,string[]> = Object.create(null) as Record<string, string[]>;
  const byPath: Record<string,string[]> = Object.create(null) as Record<string, string[]>;
  const outgoing: Record<string,string[]> = Object.create(null) as Record<string, string[]>;
  const incoming: Record<string,string[]> = Object.create(null) as Record<string, string[]>;
  for (const node of nodeList) {
    for (const label of [node.name, ...node.aliases]) (byName[label] ??= []).push(node.id);
    if (node.source?.path) (byPath[node.source.path] ??= []).push(node.id);
  }
  for (const edge of edgeList) {
    (outgoing[edge.source] ??= []).push(edge.id);
    (incoming[edge.target] ??= []).push(edge.id);
  }
  for (const index of [byName, byPath, outgoing, incoming]) {
    for (const key of Object.keys(index)) index[key]!.sort();
  }
  const unresolvedEdges = edgeList.filter((edge) => edge.provenance.some((p) =>
    p.resolution === "unresolved" || p.resolution === "ambiguous")).length;
  const syntacticEdges = edgeList.filter((edge) => edge.provenance.some((p) => p.resolution === "syntactic")).length;
  return {
    schemaVersion: 1, generator: "legacy-to-new-code-evidence-graph",
    nodes: nodeList, edges: edgeList,
    ...(semanticGraph ? {
      semantic: {
        schemaVersion: semanticGraph.schemaVersion,
        generatedAt: semanticGraph.generatedAt,
        generator: semanticGraph.generator,
        repository: semanticGraph.repository,
        coverage: semanticGraph.coverage,
        platforms: semanticGraph.platforms,
        unresolved: semanticGraph.unresolved.map((item) => {
          const sourceNodeId = item.source ? semanticIds.get(item.source) : undefined;
          const candidateNodeIds = item.candidateTargets?.map((id) => semanticIds.get(id))
            .filter((id): id is string => Boolean(id));
          return {
            ...item,
            ...(sourceNodeId ? { sourceNodeId } : {}),
            ...(item.candidateTargets?.length ? { candidateNodeIds: candidateNodeIds ?? [] } : {}),
          };
        }),
        cobolFindings: semanticGraph.cobolFindings,
        stats: semanticGraph.stats,
      },
    } : {}),
    indexes: {
      byName, byPath, outgoing, incoming,
      nodePosition: Object.fromEntries(nodeList.map((node, index) => [node.id, index])),
      edgePosition: Object.fromEntries(edgeList.map((edge, index) => [edge.id, index])),
    },
    coverage: {
      entityGraphNodes: entityGraph.entities.length, entityGraphEdges: entityGraph.relations.length,
      semanticGraphNodes: semanticGraph?.nodes.length ?? 0, semanticGraphEdges: semanticGraph?.edges.length ?? 0,
      semanticUnresolved: semanticGraph?.unresolved.length ?? 0,
      semanticPlatforms: semanticGraph?.platforms.length ?? 0,
      semanticCobolFindings: semanticGraph?.cobolFindings.length ?? 0,
      mergedNodes: nodeList.length, mergedEdges: edgeList.length, unresolvedEdges, syntacticEdges,
    },
  };
}

export interface EvidenceGraphQuery {
  nodeId: string;
  direction?: "outgoing" | "incoming" | "both";
  relationTypes?: EvidenceRelationType[];
  maxDepth?: number;
  maxNodes?: number;
  maxEdges?: number;
}
export interface EvidenceGraphTraversalResult {
  nodes: CodeEvidenceNode[];
  edges: CodeEvidenceEdge[];
  depthByNode: Record<string, number>;
  truncated: boolean;
  visitedNodes: number;
  visitedEdges: number;
}
function nodeLookup(graph: CodeEvidenceGraph): (id: string) => CodeEvidenceNode | undefined {
  const positions = graph.indexes.nodePosition;
  if (positions) return (id) => {
    const position = positions[id];
    return position === undefined ? undefined : graph.nodes[position];
  };
  const map = new Map(graph.nodes.map((node) => [node.id, node]));
  return (id) => map.get(id);
}
function edgeLookup(graph: CodeEvidenceGraph): (id: string) => CodeEvidenceEdge | undefined {
  const positions = graph.indexes.edgePosition;
  if (positions) return (id) => {
    const position = positions[id];
    return position === undefined ? undefined : graph.edges[position];
  };
  const map = new Map(graph.edges.map((edge) => [edge.id, edge]));
  return (id) => map.get(id);
}
export function queryCodeEvidenceGraph(graph: CodeEvidenceGraph, query: EvidenceGraphQuery): EvidenceGraphTraversalResult {
  const maxDepth = Math.max(0, Math.min(8, Math.floor(query.maxDepth ?? 1)));
  const maxNodes = Math.max(1, Math.min(100_000, Math.floor(query.maxNodes ?? 20_000)));
  const maxEdges = Math.max(1, Math.min(500_000, Math.floor(query.maxEdges ?? 50_000)));
  const direction = query.direction ?? "both";
  const relationTypes = query.relationTypes ? new Set(query.relationTypes) : undefined;
  const getNode = nodeLookup(graph);
  const getEdge = edgeLookup(graph);
  if (!getNode(query.nodeId)) {
    return { nodes: [], edges: [], depthByNode: {}, truncated: false, visitedNodes: 0, visitedEdges: 0 };
  }
  const depthByNode: Record<string, number> = { [query.nodeId]: 0 };
  const selectedEdges = new Set<string>();
  const queue = [query.nodeId];
  let cursor = 0;
  let visitedEdges = 0;
  let visitedNodes = 1;
  let truncated = false;
  while (cursor < queue.length && !truncated) {
    const current = queue[cursor++]!;
    const depth = depthByNode[current]!;
    if (depth >= maxDepth) continue;
    const adjacency = [
      direction !== "incoming" ? graph.indexes.outgoing[current] ?? [] : [],
      direction !== "outgoing" ? graph.indexes.incoming[current] ?? [] : [],
    ];
    for (const edgeIds of adjacency) {
      for (const edgeId of edgeIds) {
        if (selectedEdges.has(edgeId)) continue;
        const edge = getEdge(edgeId);
        if (!edge || (relationTypes && !relationTypes.has(edge.type))) continue;
        visitedEdges += 1;
        if (visitedEdges > maxEdges) { truncated = true; break; }
        selectedEdges.add(edgeId);
        const next = edge.source === current ? edge.target : edge.source;
        if (depthByNode[next] === undefined) {
          if (visitedNodes >= maxNodes) { truncated = true; break; }
          depthByNode[next] = depth + 1;
          visitedNodes += 1;
          queue.push(next);
        }
      }
      if (truncated) break;
    }
  }
  return {
    nodes: Object.keys(depthByNode).sort().map((id) => getNode(id)!).filter(Boolean),
    edges: [...selectedEdges].sort().map((id) => getEdge(id)!).filter(Boolean),
    depthByNode, truncated, visitedNodes, visitedEdges,
  };
}

export interface EvidencePathQuery {
  fromNodeId: string;
  toNodeId: string;
  direction?: "outgoing" | "incoming" | "both";
  relationTypes?: EvidenceRelationType[];
  maxDepth?: number;
  maxPaths?: number;
  maxVisitedNodes?: number;
  maxVisitedEdges?: number;
}
export interface EvidenceGraphPath {
  nodeIds: string[];
  edgeIds: string[];
  depth: number;
}
export interface EvidencePathSearchResult {
  paths: EvidenceGraphPath[];
  truncated: boolean;
  visitedNodes: number;
  visitedEdges: number;
}

/**
 * Search shortest paths with bounded node/edge expansion. Predecessor lists avoid
 * enumerating every simple path in a high-fanout graph before the destination is found.
 */
export function findCodeEvidencePathsDetailed(graph: CodeEvidenceGraph, query: EvidencePathQuery): EvidencePathSearchResult {
  const maxDepth = Math.max(0, Math.min(8, Math.floor(query.maxDepth ?? 4)));
  const maxPaths = Math.max(1, Math.min(32, Math.floor(query.maxPaths ?? 8)));
  const maxNodes = Math.max(1, Math.min(100_000, Math.floor(query.maxVisitedNodes ?? 20_000)));
  const maxEdges = Math.max(1, Math.min(500_000, Math.floor(query.maxVisitedEdges ?? 50_000)));
  const direction = query.direction ?? "outgoing";
  const allowed = query.relationTypes ? new Set(query.relationTypes) : undefined;
  const getNode = nodeLookup(graph);
  const getEdge = edgeLookup(graph);
  if (!getNode(query.fromNodeId) || !getNode(query.toNodeId)) {
    return { paths: [], truncated: false, visitedNodes: 0, visitedEdges: 0 };
  }
  if (query.fromNodeId === query.toNodeId) {
    return { paths: [{ nodeIds: [query.fromNodeId], edgeIds: [], depth: 0 }],
      truncated: false, visitedNodes: 1, visitedEdges: 0 };
  }

  const distance = new Map<string, number>([[query.fromNodeId, 0]]);
  const predecessors = new Map<string, Array<{ nodeId: string; edgeId: string }>>();
  const queue = [query.fromNodeId];
  let cursor = 0;
  let visitedEdges = 0;
  let foundDepth: number | undefined;
  let truncated = false;
  while (cursor < queue.length && !truncated) {
    const current = queue[cursor++]!;
    const depth = distance.get(current)!;
    if (depth >= maxDepth || (foundDepth !== undefined && depth >= foundDepth)) continue;
    const adjacency = [
      direction !== "incoming" ? graph.indexes.outgoing[current] ?? [] : [],
      direction !== "outgoing" ? graph.indexes.incoming[current] ?? [] : [],
    ];
    for (const edgeIds of adjacency) {
      for (const edgeId of edgeIds) {
        const edge = getEdge(edgeId);
        if (!edge || (allowed && !allowed.has(edge.type))) continue;
        visitedEdges += 1;
        if (visitedEdges > maxEdges) { truncated = true; break; }
        const next = edge.source === current ? edge.target : edge.source;
        const nextDepth = depth + 1;
        const knownDepth = distance.get(next);
        if (knownDepth === undefined) {
          if (distance.size >= maxNodes) { truncated = true; break; }
          distance.set(next, nextDepth);
          predecessors.set(next, [{ nodeId: current, edgeId }]);
          queue.push(next);
        } else if (knownDepth === nextDepth) {
          const parents = predecessors.get(next) ?? [];
          if (parents.length < maxPaths && !parents.some((item) => item.edgeId === edgeId)) {
            parents.push({ nodeId: current, edgeId });
            parents.sort((a, b) => a.edgeId.localeCompare(b.edgeId));
            predecessors.set(next, parents);
          }
        }
        if (next === query.toNodeId) foundDepth = Math.min(foundDepth ?? nextDepth, nextDepth);
      }
      if (truncated) break;
    }
  }

  const paths: EvidenceGraphPath[] = [];
  const reverseNodes = [query.toNodeId];
  const reverseEdges: string[] = [];
  const reconstruct = (nodeId: string): void => {
    if (paths.length >= maxPaths) return;
    if (nodeId === query.fromNodeId) {
      paths.push({
        nodeIds: [...reverseNodes].reverse(),
        edgeIds: [...reverseEdges].reverse(),
        depth: reverseEdges.length,
      });
      return;
    }
    for (const parent of predecessors.get(nodeId) ?? []) {
      if (paths.length >= maxPaths) break;
      reverseNodes.push(parent.nodeId);
      reverseEdges.push(parent.edgeId);
      reconstruct(parent.nodeId);
      reverseEdges.pop();
      reverseNodes.pop();
    }
  };
  if (foundDepth !== undefined) reconstruct(query.toNodeId);
  paths.sort((a, b) => a.edgeIds.join("|").localeCompare(b.edgeIds.join("|")));
  return { paths, truncated, visitedNodes: distance.size, visitedEdges };
}

export function findCodeEvidencePaths(graph: CodeEvidenceGraph, query: EvidencePathQuery): EvidenceGraphPath[] {
  return findCodeEvidencePathsDetailed(graph, query).paths;
}

/** Return the bounded dependency/impact neighborhood rooted at a node. */
export function getCodeEvidenceImpact(
  graph: CodeEvidenceGraph,
  nodeId: string,
  options: Omit<EvidenceGraphQuery, "nodeId"> = {},
): ReturnType<typeof queryCodeEvidenceGraph> {
  return queryCodeEvidenceGraph(graph, { nodeId, direction: options.direction ?? "incoming", ...options });
}
