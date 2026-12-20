import { createHash } from "node:crypto";
import { lstat, readFile, realpath } from "node:fs/promises";
import { isAbsolute, relative, resolve, sep } from "node:path";
import type { CodeEvidenceGraph, CodeEvidenceNode, CodeEvidenceEdge, EvidenceProvenance } from "./evidence-graph.js";
import { redactSensitiveValues } from "./scanner.js";
import { writeWorkspaceFile } from "../storage/artifacts.js";

export type SemanticCandidateKind =
  | "unresolved-call"
  | "unresolved-relation"
  | "inferred-relation"
  | "unknown-node";

export interface SemanticSourceExcerpt {
  path: string;
  startLine: number;
  endLine: number;
  content: string;
}

export interface SemanticEvidencePacket {
  id: string;
  kind: SemanticCandidateKind;
  question: string;
  nodeIds: string[];
  edgeIds: string[];
  nodes: CodeEvidenceNode[];
  edges: CodeEvidenceEdge[];
  provenance: EvidenceProvenance[];
  sourceExcerpts: SemanticSourceExcerpt[];
  estimatedInputTokens: number;
  characterCount: number;
}

export interface SemanticAnalysisQueue {
  schemaVersion: 1;
  generator: "legacy-to-new-semantic-queue";
  generatedAt: string;
  graphFingerprint: string;
  limits: SemanticQueueLimits;
  coverage: {
    candidateCount: number;
    emittedCount: number;
    omittedCandidates: number;
    byKind: Record<SemanticCandidateKind, number>;
    packetsWithSource: number;
    packetsWithoutSource: number;
    totalCharacters: number;
    estimatedInputTokens: number;
    tokenEstimateMethod: "characters-divided-by-four";
  };
  packets: SemanticEvidencePacket[];
}

interface CandidateDraft {
  id: string;
  kind: SemanticCandidateKind;
  priority: number;
  question: string;
  nodeIds: string[];
  edgeIds: string[];
  provenance: EvidenceProvenance[];
}

interface SemanticQueueLimits {
  maxCandidates: number;
  maxRelatedNodes: number;
  maxRelatedEdges: number;
  maxExcerptFiles: number;
  maxSourceFilesRead: number;
  maxPacketCharacters: number;
  maxTotalCharacters: number;
}
const DEFAULT_LIMITS: SemanticQueueLimits = {
  maxCandidates: 500,
  maxRelatedNodes: 12,
  maxRelatedEdges: 16,
  maxExcerptFiles: 1,
  maxSourceFilesRead: 64,
  maxPacketCharacters: 12_000,
  maxTotalCharacters: 1_500_000,
};

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function candidateId(kind: SemanticCandidateKind, identity: string): string {
  return "semantic-" + sha256(kind + ":" + identity).slice(0, 20);
}

function collectCandidates(graph: CodeEvidenceGraph): CandidateDraft[] {
  const candidates = new Map<string, CandidateDraft>();
  for (const edge of graph.edges) {
    const provenance = edge.provenance;
    const unresolved = provenance.filter((item) =>
      item.resolution === "unresolved" || item.resolution === "ambiguous");
    const syntacticCall = edge.type === "calls"
      ? provenance.filter((item) => item.resolution === "syntactic")
      : [];
    const inferred = provenance.filter((item) => item.resolution === "inferred");
    const kind: SemanticCandidateKind | undefined = unresolved.length ? "unresolved-relation"
      : syntacticCall.length ? "unresolved-call"
      : inferred.length ? "inferred-relation" : undefined;
    if (!kind) continue;
    const evidence = unresolved.length ? unresolved : syntacticCall.length ? syntacticCall : inferred;
    const id = candidateId(kind, edge.id);
    candidates.set(id, {
      id, kind, priority: kind === "unresolved-relation" ? 1 : kind === "unresolved-call" ? 2 : 3,
      question: kind === "unresolved-call"
        ? "判断该语法调用点是否能绑定到本仓库符号、外部入口或动态调用目标；证据不足时必须保留 unresolved。"
        : kind === "unresolved-relation"
          ? "判断这条关系是否能由现有源码或外部证据确认；不能确认时保留 unresolved。"
          : "核验这条推断关系是否有足够证据；区分直接证据、推断和未知。",
      nodeIds: [edge.source, edge.target, ...(edge.candidateTargetIds ?? [])], edgeIds: [edge.id], provenance: evidence,
    });
  }
  for (const node of graph.nodes) {
    if (node.kind !== "unknown") continue;
    const id = candidateId("unknown-node", node.id);
    candidates.set(id, {
      id, kind: "unknown-node", priority: 2,
      question: "识别该节点代表的语言构造或资源类型；仅根据引用证据分类，不能确定时保留 unknown。",
      nodeIds: [node.id], edgeIds: [],
      provenance: node.provenance,
    });
  }
  return [...candidates.values()].sort((a, b) =>
    a.priority - b.priority || a.id.localeCompare(b.id));
}

async function readExcerpt(
  rootReal: string,
  path: string,
  line: number,
  cache: Map<string, string[]>,
  maxSourceFilesRead: number,
): Promise<SemanticSourceExcerpt | undefined> {
  if (!path || !Number.isInteger(line) || line < 1) return undefined;
  let lines = cache.get(path);
  if (!lines) {
    if (cache.size >= maxSourceFilesRead) return undefined;
    try {
      const absolute = resolve(rootReal, path);
      const rel = relative(rootReal, absolute);
      if (isAbsolute(rel) || rel === ".." || rel.startsWith(".." + sep)) return undefined;
      const info = await lstat(absolute);
      if (info.isSymbolicLink() || !info.isFile() || info.size > 1024 * 1024) return undefined;
      const real = await realpath(absolute);
      const realRelative = relative(rootReal, real);
      if (isAbsolute(realRelative) || realRelative === ".." || realRelative.startsWith(".." + sep)) return undefined;
      const bytes = await readFile(absolute);
      if (bytes.includes(0)) return undefined;
      lines = redactSensitiveValues(bytes.toString("utf8")).split(/\r?\n/);
      cache.set(path, lines);
    } catch {
      return undefined;
    }
  }
  const startLine = Math.max(1, line - 8);
  const endLine = Math.min(lines.length, startLine + 23);
  if (startLine > lines.length) return undefined;
  const content = lines.slice(startLine - 1, endLine)
    .map((item, index) => String(startLine + index).padStart(5, " ") + " | " + item)
    .join("\n").slice(0, 3_000);
  return { path, startLine, endLine, content };
}

export async function buildSemanticAnalysisQueue(
  rootPath: string,
  graph: CodeEvidenceGraph,
  options: Partial<SemanticQueueLimits> = {},
): Promise<SemanticAnalysisQueue> {
  const limits = { ...DEFAULT_LIMITS, ...options };
  const rootReal = await realpath(resolve(rootPath));
  const drafts = collectCandidates(graph);
  const selected = drafts.slice(0, limits.maxCandidates);
  const nodesById = new Map(graph.nodes.map((node) => [node.id, node]));
  const edgesById = new Map(graph.edges.map((edge) => [edge.id, edge]));
  const excerptCache = new Map<string, string[]>();
  const packets: SemanticEvidencePacket[] = [];
  let totalCharacters = 0;

  for (const draft of selected) {
    const relatedEdgeIds = new Set(draft.edgeIds);
    for (const nodeId of draft.nodeIds) {
      for (const edgeId of graph.indexes.outgoing[nodeId] ?? []) relatedEdgeIds.add(edgeId);
      for (const edgeId of graph.indexes.incoming[nodeId] ?? []) relatedEdgeIds.add(edgeId);
    }
    const edgeIds = [...relatedEdgeIds].sort().slice(0, limits.maxRelatedEdges);
    let edges = edgeIds.map((id) => edgesById.get(id)).filter((item): item is CodeEvidenceEdge => Boolean(item));
    const relatedNodeIds = new Set(draft.nodeIds);
    for (const edge of edges) {
      relatedNodeIds.add(edge.source);
      relatedNodeIds.add(edge.target);
    }
    const nodeIds = [...relatedNodeIds].sort().slice(0, limits.maxRelatedNodes);
    let nodes = nodeIds.map((id) => nodesById.get(id)).filter((item): item is CodeEvidenceNode => Boolean(item));
    const provenance = [...draft.provenance, ...edges.flatMap((edge) => edge.provenance)]
      .filter((item, index, all) => all.findIndex((other) => JSON.stringify(other) === JSON.stringify(item)) === index)
      .sort((a, b) => (a.path ?? "").localeCompare(b.path ?? "") || (a.line ?? 0) - (b.line ?? 0));
    const excerptRefs = new Map<string, number>();
    for (const item of provenance) {
      if (item.path && item.line) excerptRefs.set(item.path, Math.min(excerptRefs.get(item.path) ?? item.line, item.line));
    }
    let sourceExcerpts: SemanticSourceExcerpt[] = [];
    for (const [path, line] of [...excerptRefs.entries()].slice(0, limits.maxExcerptFiles)) {
      const excerpt = await readExcerpt(rootReal, path, line, excerptCache, limits.maxSourceFilesRead);
      if (excerpt) sourceExcerpts.push(excerpt);
    }
    let packetProvenance = provenance;
    let characterCount = JSON.stringify({
      question: draft.question, nodes, edges, provenance: packetProvenance, sourceExcerpts,
    }).length;
    if (characterCount > limits.maxPacketCharacters) {
      edges = edges.filter((edge) => draft.edgeIds.includes(edge.id));
      nodes = nodes.filter((node) => draft.nodeIds.includes(node.id));
      packetProvenance = draft.provenance.slice(0, 8);
      sourceExcerpts = sourceExcerpts.slice(0, 1).map((item) => ({ ...item, content: item.content.slice(0, 1_200) }));
      characterCount = JSON.stringify({
        question: draft.question, nodes, edges, provenance: packetProvenance, sourceExcerpts,
      }).length;
      if (characterCount > limits.maxPacketCharacters) {
        sourceExcerpts = [];
        packetProvenance = draft.provenance.slice(0, 4);
        characterCount = JSON.stringify({
          question: draft.question, nodes, edges, provenance: packetProvenance,
        }).length;
      }
    }
    if (totalCharacters + characterCount > limits.maxTotalCharacters) break;
    packets.push({
      id: draft.id, kind: draft.kind, question: draft.question,
      nodeIds: nodes.map((node) => node.id), edgeIds: edges.map((edge) => edge.id),
      nodes, edges, provenance: packetProvenance,
      sourceExcerpts,
      characterCount, estimatedInputTokens: Math.ceil(characterCount / 4),
    });
    totalCharacters += characterCount;
  }

  const byKind: Record<SemanticCandidateKind, number> = {
    "unresolved-call": 0, "unresolved-relation": 0, "inferred-relation": 0, "unknown-node": 0,
  };
  for (const draft of drafts) byKind[draft.kind] += 1;

  const graphFingerprint = sha256(JSON.stringify({
    schemaVersion: graph.schemaVersion, nodes: graph.nodes, edges: graph.edges,
  }));
  return {
    schemaVersion: 1, generator: "legacy-to-new-semantic-queue",
    generatedAt: new Date().toISOString(), graphFingerprint, limits,
    coverage: {
      candidateCount: drafts.length, emittedCount: packets.length,
      omittedCandidates: Math.max(0, drafts.length - packets.length), byKind,
      packetsWithSource: packets.filter((packet) => packet.sourceExcerpts.length > 0).length,
      packetsWithoutSource: packets.filter((packet) => packet.sourceExcerpts.length === 0).length,
      totalCharacters, estimatedInputTokens: Math.ceil(totalCharacters / 4),
      tokenEstimateMethod: "characters-divided-by-four",
    },
    packets,
  };
}

export async function writeSemanticAnalysisQueue(rootPath: string, graph: CodeEvidenceGraph): Promise<SemanticAnalysisQueue> {
  const queue = await buildSemanticAnalysisQueue(rootPath, graph);
  await writeWorkspaceFile(rootPath, "semantic-analysis-queue.json", JSON.stringify(queue, null, 2) + "\n");
  return queue;
}
