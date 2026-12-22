export { CopilotProvider } from "./agents/copilot.js";
export { TencentProvider } from "./agents/tencent.js";
export { createAgentProvider } from "./agents/factory.js";
export { createSmartFunc, smartFunc } from "./agents/smart-function.js";
export type {
  SmartFuncContextItem,
  SmartFuncImageMimeType,
  SmartFuncInput,
  SmartFuncConfig,
} from "./agents/smart-function.js";
export type { AgentProvider, ProviderId, TextGenerationRequest, TextGenerationResult } from "./agents/types.js";
export { loadConfig } from "./config.js";
export { collectContextFiles, scanRepository } from "./discovery/scanner.js";
export type { ContextFile, DiscoverySnapshot, ScannedFile } from "./discovery/scanner.js";
export { analyzeRepositoryAst } from "./discovery/ast.js";
export type { AstSnapshot, AstFileResult, AstSymbol, AstImport, AstCall } from "./discovery/ast.js";
export { buildEntityGraph, mergeEntityGraphs } from "./discovery/entity-graph.js";
export type { EntityGraph, KnowledgeEntity, KnowledgeRelation } from "./discovery/entity-graph.js";
export { loadCapabilitySkill, loadSkill, loadWorkflowSkill } from "./skills/loader.js";
export type { AgentSkill } from "./skills/loader.js";
export { initializeWorkspace, loadWorkspace, migrateWorkspace, startTask, markCheckDone, completeTask, approveTask } from "./workspace/store.js";
export type { WorkspaceContext, WorkspaceTask, TasksDocument, TaskCheck } from "./workspace/types.js";
export { createAssessment, createMigrationPlan } from "./modernization/service.js";
export { readArtifact, writeArtifact } from "./storage/artifacts.js";
export * from "./business-logic/index.js";

export { importBehaviorRun, compareBehaviorRun } from "./modernization/behavior-baseline.js";
export type { BehaviorRun, BehaviorComparison } from "./modernization/behavior-baseline.js";

export { analyzeLegacyHazards, verifyLegacyHazards } from "./modernization/legacy-hazards.js";
export type { LegacyHazardReport, LegacyHazardFinding } from "./modernization/legacy-hazards.js";

export { buildCodeEvidenceGraph, queryCodeEvidenceGraph } from "./discovery/evidence-graph.js";
export type { CodeEvidenceGraph, CodeEvidenceNode, CodeEvidenceEdge, EvidenceProvenance, EvidenceGraphQuery } from "./discovery/evidence-graph.js";

export { findCodeEvidencePaths, findCodeEvidencePathsDetailed, getCodeEvidenceImpact } from "./discovery/evidence-graph.js";
export type { EvidencePathQuery, EvidenceGraphPath, EvidencePathSearchResult, EvidenceGraphTraversalResult } from "./discovery/evidence-graph.js";

export { buildSemanticAnalysisQueue, writeSemanticAnalysisQueue } from "./discovery/semantic-queue.js";
export type { SemanticAnalysisQueue, SemanticEvidencePacket, SemanticCandidateKind } from "./discovery/semantic-queue.js";

export { renderSemanticPreAnalysisReview, runSemanticPreAnalysis } from "./modernization/semantic-preanalysis.js";
export type { SemanticPreAnalysisRun, SemanticPreAnalysisFinding } from "./modernization/semantic-preanalysis.js";

export { buildCoverageLedger } from "./discovery/coverage-ledger.js";
export type { CoverageLedger, CoverageFileStatus } from "./discovery/coverage-ledger.js";
