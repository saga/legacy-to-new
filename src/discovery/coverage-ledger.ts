import { createHash } from "node:crypto";
import { isAstSourceFile, summarizeUnparsedSourceFiles, type AstSnapshot } from "./ast.js";
import type { CodeEvidenceGraph } from "./evidence-graph.js";
import type { DiscoverySnapshot } from "./scanner.js";
import { classifyRepositoryFile, FILE_ROLES, type FileRole, type FileRoleConfidence } from "./file-classification.js";

export type CoverageFileStatus =
  | "parsed" | "syntax_error" | "parser_error" | "not_analyzed"
  | "unparsed_source" | "not_ast_source";

export interface CoverageLedger {
  schemaVersion: 1;
  generator: "legacy-to-new-coverage-ledger";
  generatedAt: string;
  sourceInventoryDigest: string;
  inventory: {
    totalFiles: number;
    truncated: boolean;
    truncationReasons: string[];
    exclusions: DiscoverySnapshot["exclusions"];
    byLanguage: Record<string, number>;
    byExtension: Record<string, number>;
    fileRoles: {
      counts: Record<FileRole, number>;
      samples: Partial<Record<FileRole, string[]>>;
      recommendedExclusions: Array<{ path: string; role: FileRole; confidence: FileRoleConfidence; reason: string }>;
    };
  };
  ast: {
    candidateFiles: number;
    analyzedFiles: number;
    parsedFiles: number;
    syntaxErrorFiles: number;
    parserErrorFiles: number;
    notAnalyzedFiles: number;
    notAstSourceFiles: number;
    unparsedSourceFiles: ReturnType<typeof summarizeUnparsedSourceFiles>;
    byLanguage: Record<string, {
      analyzed: number; parsed: number; syntaxErrors: number; parserErrors: number;
      notAnalyzed: number; unparsedSource: number; notAstSource: number;
    }>;
    fileStatuses: Array<{ path: string; language: string; extension: string; status: CoverageFileStatus }>;
  };
  codeEvidenceGraph: {
    nodes: number;
    relations: number;
    byNodeType: Record<string, number>;
    byRelationType: Record<string, number>;
    byResolution: Record<string, number>;
  };
  semantic?: {
    nodes: number;
    edges: number;
    unresolved: number;
    compilerLspEdges: number;
    runtimeSpans: number;
    byEvidence: Record<string, number>;
    byRelationType: Record<string, number>;
    externalEvidence: NonNullable<CodeEvidenceGraph["semantic"]>["coverage"]["externalEvidence"];
  };
  gaps: Array<{ code: string; severity: "info" | "warning"; count: number; detail: string }>;
}

function sortedCounts(counts: Record<string, number>): Record<string, number> {
  return Object.fromEntries(Object.entries(counts).sort(([left], [right]) => left.localeCompare(right)));
}

export function buildCoverageLedger(
  snapshot: DiscoverySnapshot,
  ast: AstSnapshot,
  codeEvidenceGraph: CodeEvidenceGraph,
): CoverageLedger {
  const inventoryByLanguage: Record<string, number> = Object.create(null) as Record<string, number>;
  const inventoryByExtension: Record<string, number> = Object.create(null) as Record<string, number>;
  const fileRoleCounts = Object.fromEntries(FILE_ROLES.map((role) => [role, 0])) as Record<FileRole, number>;
  const fileRoleSamples: Partial<Record<FileRole, string[]>> = {};
  const recommendedExclusions: CoverageLedger["inventory"]["fileRoles"]["recommendedExclusions"] = [];
  const astByPath = new Map(ast.files.map((file) => [file.path, file]));
  const unparsedSourceFiles = summarizeUnparsedSourceFiles(snapshot);
  const unparsedExtensions = new Set(Object.keys(unparsedSourceFiles.byExtension));
  const byLanguage = new Map<string, {
    analyzed: number; parsed: number; syntaxErrors: number; parserErrors: number;
    notAnalyzed: number; unparsedSource: number; notAstSource: number;
  }>();
  const fileStatuses: CoverageLedger["ast"]["fileStatuses"] = [];
  const pathInventory = snapshot.files.map((file) => ({
    path: file.path, extension: file.extension, language: file.language, sizeBytes: file.sizeBytes,
    fileRole: file.fileRole ?? classifyRepositoryFile(file.path, file.extension, file.language).fileRole,
  })).sort((a, b) => a.path.localeCompare(b.path));
  const sourceInventoryDigest = createHash("sha256").update(JSON.stringify(pathInventory)).digest("hex");
  let notAnalyzedFiles = 0;
  let notAstSourceFiles = 0;

  for (const file of snapshot.files) {
    inventoryByLanguage[file.language] = (inventoryByLanguage[file.language] ?? 0) + 1;
    inventoryByExtension[file.extension] = (inventoryByExtension[file.extension] ?? 0) + 1;
    const classification = file.fileRole
      ? { fileRole: file.fileRole, fileRoleConfidence: file.fileRoleConfidence ?? "low",
          fileRoleReason: file.fileRoleReason ?? "由兼容旧版扫描快照推导。", recommendedExclude: file.recommendedExclude ?? false }
      : classifyRepositoryFile(file.path, file.extension, file.language);
    fileRoleCounts[classification.fileRole] += 1;
    const samples = fileRoleSamples[classification.fileRole] ?? [];
    if (samples.length < 8) samples.push(file.path);
    fileRoleSamples[classification.fileRole] = samples;
    if (classification.recommendedExclude) recommendedExclusions.push({
      path: file.path, role: classification.fileRole, confidence: classification.fileRoleConfidence,
      reason: classification.fileRoleReason,
    });
    const parsed = astByPath.get(file.path);
    let status: CoverageFileStatus;
    if (parsed) status = parsed.status;
    else if (isAstSourceFile(file)) { status = "not_analyzed"; notAnalyzedFiles += 1; }
    else if (unparsedExtensions.has(file.extension)) status = "unparsed_source";
    else { status = "not_ast_source"; notAstSourceFiles += 1; }
    fileStatuses.push({ path: file.path, language: file.language, extension: file.extension, status });
    const counts = byLanguage.get(file.language) ?? {
      analyzed: 0, parsed: 0, syntaxErrors: 0, parserErrors: 0,
      notAnalyzed: 0, unparsedSource: 0, notAstSource: 0,
    };
    if (status === "parsed") { counts.analyzed += 1; counts.parsed += 1; }
    else if (status === "syntax_error") { counts.analyzed += 1; counts.syntaxErrors += 1; }
    else if (status === "parser_error") { counts.analyzed += 1; counts.parserErrors += 1; }
    else if (status === "not_analyzed") counts.notAnalyzed += 1;
    else if (status === "unparsed_source") counts.unparsedSource += 1;
    else if (status === "not_ast_source") counts.notAstSource += 1;
    byLanguage.set(file.language, counts);
  }

  const nodeTypes: Record<string, number> = Object.create(null) as Record<string, number>;
  const relationTypes: Record<string, number> = Object.create(null) as Record<string, number>;
  const resolutions: Record<string, number> = Object.create(null) as Record<string, number>;
  for (const node of codeEvidenceGraph.nodes) {
    nodeTypes[node.kind] = (nodeTypes[node.kind] ?? 0) + 1;
  }
  for (const edge of codeEvidenceGraph.edges) {
    relationTypes[edge.type] = (relationTypes[edge.type] ?? 0) + 1;
    const provenanceResolutions = edge.provenance.map((item) => item.resolution);
    const resolution = provenanceResolutions.includes("unresolved") ? "unresolved"
      : provenanceResolutions.includes("ambiguous") ? "ambiguous"
      : provenanceResolutions.includes("observed") ? "observed"
      : provenanceResolutions.includes("resolved") ? "resolved"
      : provenanceResolutions.includes("inferred") ? "inferred"
      : provenanceResolutions.includes("syntactic") ? "syntactic" : "unknown";
    resolutions[resolution] = (resolutions[resolution] ?? 0) + 1;
  }

  const gaps: CoverageLedger["gaps"] = [];
  if (snapshot.truncated) gaps.push({
    code: "INVENTORY_TRUNCATED", severity: "warning", count: 1,
    detail: "File inventory reached its configured limit; undiscovered files are outside this ledger.",
  });
  if (notAnalyzedFiles > 0) gaps.push({
    code: "AST_NOT_ANALYZED", severity: "warning", count: notAnalyzedFiles,
    detail: "Files were eligible for AST parsing but were not included in the current AST snapshot.",
  });
  if (ast.coverage?.unsupportedFiles) gaps.push({
    code: "AST_UNSUPPORTED_OR_UNPARSED", severity: "warning", count: ast.coverage.unsupportedFiles,
    detail: "Source-like files lack a supported parser or parser asset; inspect unparsedSourceFiles.byExtension.",
  });
  const unresolvedRelations = (resolutions.unresolved ?? 0) + (resolutions.ambiguous ?? 0);
  if (unresolvedRelations > 0) gaps.push({
    code: "RELATIONS_UNRESOLVED_OR_AMBIGUOUS", severity: "warning", count: unresolvedRelations,
    detail: "These relations are unresolved or ambiguous and must not be treated as confirmed dependencies.",
  });

  const semanticEvidence: Record<string, number> = Object.create(null) as Record<string, number>;
  const semanticRelations: Record<string, number> = Object.create(null) as Record<string, number>;
  const semantic = codeEvidenceGraph.semantic;
  if (semantic) {
    for (const [key, count] of Object.entries(semantic.stats.edgesByEvidence)) semanticEvidence[key] = count;
    for (const [key, count] of Object.entries(semantic.stats.edgesByType)) semanticRelations[key] = count;
    if (semantic.unresolved.length > 0) gaps.push({
      code: "SEMANTIC_EVIDENCE_UNRESOLVED", severity: "warning", count: semantic.unresolved.length,
      detail: "统一图 semantic 区域包含 unresolved 证据；请检查每项的类别和源码位置。",
    });
  }

  return {
    schemaVersion: 1, generator: "legacy-to-new-coverage-ledger",
    generatedAt: new Date().toISOString(), sourceInventoryDigest,
    inventory: {
      totalFiles: snapshot.totalFiles, truncated: snapshot.truncated,
      truncationReasons: [...snapshot.truncationReasons].sort(), exclusions: snapshot.exclusions,
      byLanguage: sortedCounts(inventoryByLanguage), byExtension: sortedCounts(inventoryByExtension),
      fileRoles: {
        counts: Object.fromEntries(FILE_ROLES.map((role) => [role, fileRoleCounts[role]])) as Record<FileRole, number>,
        samples: Object.fromEntries(Object.entries(fileRoleSamples).sort(([a], [b]) => a.localeCompare(b))),
        recommendedExclusions: recommendedExclusions.sort((a, b) => a.path.localeCompare(b.path)),
      },
    },
    ast: {
      candidateFiles: ast.candidateFiles, analyzedFiles: ast.analyzedFiles, parsedFiles: ast.parsedFiles,
      syntaxErrorFiles: ast.coverage?.syntaxErrorFiles ?? ast.files.filter((file) => file.status === "syntax_error").length,
      parserErrorFiles: ast.coverage?.parserErrorFiles ?? ast.files.filter((file) => file.status === "parser_error").length,
      notAnalyzedFiles, notAstSourceFiles, unparsedSourceFiles,
      byLanguage: Object.fromEntries([...byLanguage.entries()].sort(([a], [b]) => a.localeCompare(b))),
      fileStatuses: fileStatuses.sort((a, b) => a.path.localeCompare(b.path)),
    },
    codeEvidenceGraph: {
      nodes: codeEvidenceGraph.nodes.length, relations: codeEvidenceGraph.edges.length,
      byNodeType: sortedCounts(nodeTypes), byRelationType: sortedCounts(relationTypes),
      byResolution: sortedCounts(resolutions),
    },
    ...(semantic ? {
      semantic: {
        nodes: semantic.stats.nodes, edges: semantic.stats.edges, unresolved: semantic.unresolved.length,
        compilerLspEdges: semantic.coverage.compilerLspEdges, runtimeSpans: semantic.coverage.runtimeSpans,
        byEvidence: sortedCounts(semanticEvidence), byRelationType: sortedCounts(semanticRelations),
        externalEvidence: semantic.coverage.externalEvidence,
      },
    } : {}),
    gaps,
  };
}
