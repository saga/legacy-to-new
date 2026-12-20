import { createHash } from "node:crypto";
import type { EntityGraph, KnowledgeEntity, KnowledgeRelation } from "./entity-graph.js";
import type { SemanticGraph, SemanticEdge, SemanticNode } from "../semantic/graph.js";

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
  evidenceClass: EvidenceClass;
  parserOrProducer: string;
  path?: string;
  line?: number;
  endLine?: number;
  artifact?: string;
  revision?: string;
  detail?: string;
  confidence: "high" | "medium" | "low";
  resolution: EvidenceResolution;
}

export interface CodeEvidenceNode {
  id: string;
  kind: EvidenceNodeKind;
  name: string;
  aliases: string[];
  source?: { path: string; line?: number; endLine?: number };
  attributes?: Record<string, string | number | boolean>;
  provenance: EvidenceProvenance[];
}

export interface CodeEvidenceEdge {
  id: string;
  source: string;
  target: string;
  type: EvidenceRelationType;
  provenance: EvidenceProvenance[];
}

export interface CodeEvidenceGraph {
  schemaVersion: 1;
  generator: "legacy-to-new-code-evidence-graph";
  nodes: CodeEvidenceNode[];
  edges: CodeEvidenceEdge[];
  indexes: {
    byName: Record<string, string[]>;
    byPath: Record<string, string[]>;
    outgoing: Record<string, string[]>;
    incoming: Record<string, string[]>;
  };
  coverage: {
    entityGraphNodes: number;
    entityGraphEdges: number;
    semanticGraphNodes: number;
    semanticGraphEdges: number;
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
function nodeKey(kind: EvidenceNodeKind, name: string, path?: string): string {
  if (kind === "file") return "file:" + normalizedName(path ?? name);
  if (kind === "symbol") return "symbol:" + normalizedName(path ?? "") + "#" + normalizedName(name);
  if (kind === "repository") return "repository:" + normalizedName(name);
  const logical = ["table","database","file_resource","queue","job","program","copybook","screen","transaction","pcb","ims_segment"].includes(kind);
  return kind + ":" + (logical ? name.toUpperCase() : normalizedName(name));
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
    entity.description.startsWith("Unresolved");
  return {
    source: "entity-graph",
    evidenceClass: unresolvedReference ? "UNKNOWN" : "EXTRACTED",
    parserOrProducer: entity.source?.parser ?? entity.provenance.method,
    ...(entity.source?.path ? { path: entity.source.path } : {}),
    ...(entity.source?.startLine ? { line: entity.source.startLine } : {}),
    ...(entity.source?.endLine ? { endLine: entity.source.endLine } : {}),
    confidence: unresolvedReference ? "low" : entity.provenance.confidence,
    resolution: unresolvedReference ? "unresolved"
      : entity.provenance.method === "import-resolution" ? "syntactic" : "resolved",
    ...(unresolvedReference ? { detail: entity.description } : {}),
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
    source: "entity-graph", evidenceClass,
    parserOrProducer: "tree-sitter/entity-graph",
    path: edge.evidence.path,
    ...(edge.evidence.line ? { line: edge.evidence.line } : {}),
    ...(detail ? { detail } : {}),
    confidence: edge.confidence,
    resolution: resolution === "ambiguous" ? "ambiguous" : resolution,
  };
}
function semanticProvenance(edge: SemanticEdge): EvidenceProvenance {
  const kind = edge.evidence.kind;
  const evidenceClass: EvidenceClass = kind === "runtime" ? "RUNTIME_OBSERVED"
    : kind === "compiler" || kind === "lsp" ? "RESOLVED"
    : kind === "static-pattern" ? "INFERRED" : "EXTRACTED";
  const resolution: EvidenceResolution = kind === "runtime" ? "observed"
    : kind === "compiler" || kind === "lsp" ? "resolved"
    : kind === "static-pattern" ? "inferred"
    : edge.type === "calls" ? "syntactic" : "inferred";
  return {
    source: "semantic-graph", evidenceClass, parserOrProducer: kind,
    ...(edge.evidence.path ? { path: edge.evidence.path } : {}),
    ...(edge.evidence.line ? { line: edge.evidence.line } : {}),
    ...(edge.evidence.artifact ? { artifact: edge.evidence.artifact } : {}),
    ...(edge.evidence.revision ? { revision: edge.evidence.revision } : {}),
    ...(edge.evidence.detail ? { detail: edge.evidence.detail } : {}),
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
    source?: CodeEvidenceNode["source"], attributes?: CodeEvidenceNode["attributes"]): string => {
    const key = nodeKey(kind, name, path);
    const id = hashId("evidence_node", key);
    const previous = nodes.get(id);
    const mergedSource = source ?? previous?.source;
    const provenanceList = previous?.provenance ?? [];
    if (!provenanceList.some((item) => JSON.stringify(item) === JSON.stringify(provenance))) provenanceList.push(provenance);
    nodes.set(id, {
      id, kind, name: previous?.name ?? name,
      aliases: [...new Set([...(previous?.aliases ?? []), ...aliases])].sort(),
      ...(mergedSource ? { source: mergedSource } : {}),
      ...(attributes ?? previous?.attributes ? { attributes: { ...(previous?.attributes ?? {}), ...(attributes ?? {}) } } : {}),
      provenance: provenanceList,
    });
    return id;
  };
  const addEdge = (source: string, target: string, type: EvidenceRelationType, provenance: EvidenceProvenance): void => {
    const id = hashId("evidence_edge", source + ":" + type + ":" + target);
    const previous = edges.get(id);
    const list = previous?.provenance ?? [];
    if (!list.some((item) => JSON.stringify(item) === JSON.stringify(provenance))) list.push(provenance);
    edges.set(id, { id, source, target, type, provenance: list });
  };

  for (const entity of entityGraph.entities) {
    const kind = canonicalKind(entity.type);
    const id = addNode(kind, entity.name, entity.source?.path, entityProvenance(entity), entity.aliases,
      entity.source ? { path: entity.source.path, ...(entity.source.startLine ? { line: entity.source.startLine } : {}),
        ...(entity.source.endLine ? { endLine: entity.source.endLine } : {}) } : undefined,
      { description: entity.description });
    entityIds.set(entity.id, id);
  }
  for (const edge of entityGraph.relations) {
    const source = entityIds.get(edge.source), target = entityIds.get(edge.target);
    if (source && target) addEdge(source, target, relationType(edge.type), entityEdgeProvenance(edge));
  }

  if (semanticGraph) {
    for (const node of semanticGraph.nodes) {
      const kind = canonicalKind(node.kind);
      const id = addNode(kind, node.name, node.source?.path, {
        source: "semantic-graph", evidenceClass: "EXTRACTED", parserOrProducer: "semantic-evidence-layer",
        ...(node.source?.path ? { path: node.source.path } : {}),
        ...(node.source?.line ? { line: node.source.line } : {}),
        ...(node.source?.endLine ? { endLine: node.source.endLine } : {}),
        confidence: "medium", resolution: "inferred",
      }, [], node.source ? { path: node.source.path, ...(node.source.line ? { line: node.source.line } : {}),
        ...(node.source.endLine ? { endLine: node.source.endLine } : {}) } : undefined, node.attributes);
      semanticIds.set(node.id, id);
    }
    for (const edge of semanticGraph.edges) {
      const source = semanticIds.get(edge.source), target = semanticIds.get(edge.target);
      if (source && target) addEdge(source, target, relationType(edge.type), semanticProvenance(edge));
    }
  }

  const nodeList = [...nodes.values()].sort((a,b)=>a.id.localeCompare(b.id));
  const edgeList = [...edges.values()].sort((a,b)=>a.id.localeCompare(b.id));
  const byName: Record<string,string[]> = {}, byPath: Record<string,string[]> = {};
  const outgoing: Record<string,string[]> = {}, incoming: Record<string,string[]> = {};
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
  const unresolvedEdges = edgeList.filter((edge) => edge.provenance.some((p) => p.resolution === "unresolved")).length;
  const syntacticEdges = edgeList.filter((edge) => edge.provenance.some((p) => p.resolution === "syntactic")).length;
  return {
    schemaVersion: 1, generator: "legacy-to-new-code-evidence-graph",
    nodes: nodeList, edges: edgeList, indexes: { byName, byPath, outgoing, incoming },
    coverage: {
      entityGraphNodes: entityGraph.entities.length, entityGraphEdges: entityGraph.relations.length,
      semanticGraphNodes: semanticGraph?.nodes.length ?? 0, semanticGraphEdges: semanticGraph?.edges.length ?? 0,
      mergedNodes: nodeList.length, mergedEdges: edgeList.length, unresolvedEdges, syntacticEdges,
    },
  };
}

export interface EvidenceGraphQuery {
  nodeId: string;
  direction?: "outgoing" | "incoming" | "both";
  relationTypes?: EvidenceRelationType[];
  maxDepth?: number;
}
export function queryCodeEvidenceGraph(graph: CodeEvidenceGraph, query: EvidenceGraphQuery): {
  nodes: CodeEvidenceNode[]; edges: CodeEvidenceEdge[]; depthByNode: Record<string, number>;
} {
  const maxDepth = Math.max(0, Math.min(8, Math.floor(query.maxDepth ?? 1)));
  const direction = query.direction ?? "both";
  const relationTypes = query.relationTypes ? new Set(query.relationTypes) : undefined;
  const nodesById = new Map(graph.nodes.map((node) => [node.id, node]));
  const edgesById = new Map(graph.edges.map((edge) => [edge.id, edge]));
  if (!nodesById.has(query.nodeId)) return { nodes: [], edges: [], depthByNode: {} };
  const depthByNode: Record<string, number> = { [query.nodeId]: 0 };
  const selectedEdges = new Set<string>();
  const queue = [query.nodeId];
  while (queue.length) {
    const current = queue.shift()!;
    const depth = depthByNode[current]!;
    if (depth >= maxDepth) continue;
    const candidates = [
      ...(direction !== "incoming" ? (graph.indexes.outgoing[current] ?? []) : []),
      ...(direction !== "outgoing" ? (graph.indexes.incoming[current] ?? []) : []),
    ];
    for (const edgeId of candidates) {
      const edge = edgesById.get(edgeId);
      if (!edge || (relationTypes && !relationTypes.has(edge.type))) continue;
      selectedEdges.add(edgeId);
      const next = edge.source === current ? edge.target : edge.source;
      if (depthByNode[next] === undefined) { depthByNode[next] = depth + 1; queue.push(next); }
    }
  }
  return {
    nodes: Object.keys(depthByNode).sort().map((id) => nodesById.get(id)!).filter(Boolean),
    edges: [...selectedEdges].sort().map((id) => edgesById.get(id)!).filter(Boolean),
    depthByNode,
  };
}

 
export interface EvidencePathQuery {
  fromNodeId: string;
  toNodeId: string;
  direction?: "outgoing" | "incoming" | "both";
  relationTypes?: EvidenceRelationType[];
  maxDepth?: number;
  maxPaths?: number;
}
export interface EvidenceGraphPath {
  nodeIds: string[];
  edgeIds: string[];
  depth: number;
}

/**
 * Find bounded, deterministic paths between two evidence nodes.
 * Returns shortest paths only; maxPaths caps ambiguous/high-fanout results.
 */
export function findCodeEvidencePaths(graph: CodeEvidenceGraph, query: EvidencePathQuery): EvidenceGraphPath[] {
  const maxDepth = Math.max(0, Math.min(8, Math.floor(query.maxDepth ?? 4)));
  const maxPaths = Math.max(1, Math.min(32, Math.floor(query.maxPaths ?? 8)));
  const direction = query.direction ?? "outgoing";
  const allowed = query.relationTypes ? new Set(query.relationTypes) : undefined;
  const nodes = new Set(graph.nodes.map((node) => node.id));
  if (!nodes.has(query.fromNodeId) || !nodes.has(query.toNodeId)) return [];
  if (query.fromNodeId === query.toNodeId) return [{ nodeIds: [query.fromNodeId], edgeIds: [], depth: 0 }];

  const edgesById = new Map(graph.edges.map((edge) => [edge.id, edge]));
  type State = { nodeId: string; nodeIds: string[]; edgeIds: string[] };
  let frontier: State[] = [{ nodeId: query.fromNodeId, nodeIds: [query.fromNodeId], edgeIds: [] }];
  const results: EvidenceGraphPath[] = [];
  let foundDepth: number | undefined;
  while (frontier.length && foundDepth === undefined) {
    const nextFrontier: State[] = [];
    for (const state of frontier) {
      if (state.edgeIds.length >= maxDepth) continue;
      const edgeIds = [
        ...(direction !== "incoming" ? (graph.indexes.outgoing[state.nodeId] ?? []) : []),
        ...(direction !== "outgoing" ? (graph.indexes.incoming[state.nodeId] ?? []) : []),
      ].sort();
      for (const edgeId of edgeIds) {
        const edge = edgesById.get(edgeId);
        if (!edge || (allowed && !allowed.has(edge.type))) continue;
        const nextId = edge.source === state.nodeId ? edge.target : edge.source;
        if (state.nodeIds.includes(nextId)) continue;
        const path: State = { nodeId: nextId, nodeIds: [...state.nodeIds, nextId], edgeIds: [...state.edgeIds, edgeId] };
        if (nextId === query.toNodeId) {
          foundDepth = path.edgeIds.length;
          results.push({ nodeIds: path.nodeIds, edgeIds: path.edgeIds, depth: foundDepth });
          if (results.length >= maxPaths) break;
        } else {
          nextFrontier.push(path);
        }
      }
      if (results.length >= maxPaths) break;
    }
    frontier = nextFrontier;
  }
  return results.sort((a, b) => a.edgeIds.join("|").localeCompare(b.edgeIds.join("|")));
}

/** Return the bounded dependency/impact neighborhood rooted at a node. */
export function getCodeEvidenceImpact(
  graph: CodeEvidenceGraph,
  nodeId: string,
  options: Omit<EvidenceGraphQuery, "nodeId"> = {},
): ReturnType<typeof queryCodeEvidenceGraph> {
  return queryCodeEvidenceGraph(graph, { nodeId, direction: options.direction ?? "incoming", ...options });
}
