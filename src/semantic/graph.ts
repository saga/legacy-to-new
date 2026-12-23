import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { createSafeRootFileReader, readFileWithinRoot } from "../storage/safe-read.js";
import { basename, isAbsolute, join, relative, resolve, sep } from "node:path";
import type { AstSnapshot } from "../discovery/ast.js";
import type { DiscoverySnapshot, ScannedFile } from "../discovery/scanner.js";
import { detectPlatformCandidates, type PlatformDetection } from "../platforms/registry.js";
import { adaptScipJsonIndex } from "./scip-adapter.js";
import { adaptClangAnalysisReport } from "./clang-adapter.js";
import { analyzeDynamicRelations } from "../discovery/dynamic-resolution.js";
import { analyzeCobolDynamicCalls } from "../discovery/cobol-dynamic-resolution.js";

export type SemanticNodeKind =
  | "repository" | "file" | "symbol" | "service" | "package" | "table" | "database"
  | "file_resource" | "queue" | "job" | "program" | "copybook" | "external"
  | "screen" | "transaction" | "pcb" | "ims_segment";

export type SemanticRelationType =
  | "contains" | "calls" | "references" | "inherits" | "implements" | "depends_on"
  | "reads_data" | "writes_data" | "reads_file" | "writes_file" | "publishes"
  | "subscribes" | "invokes" | "copies" | "performs" | "schedules" | "triggers" | "data_flow";

export type SemanticEvidenceKind =
  | "tree-sitter-syntax" | "compiler" | "lsp" | "runtime" | "static-pattern"
  | "build-manifest" | "cross-repository" | "cobol" | "jcl";

export interface SemanticNode {
  id: string;
  kind: SemanticNodeKind;
  name: string;
  repositoryId: string;
  source?: { path: string; line?: number; endLine?: number };
  attributes?: Record<string, string | number | boolean>;
}

export interface SemanticEdge {
  id: string;
  source: string;
  target: string;
  type: SemanticRelationType;
  evidence: {
    kind: SemanticEvidenceKind;
    path?: string;
    line?: number;
    artifact?: string;
    revision?: string;
    detail?: string;
    resolution?: "resolved" | "syntactic" | "inferred" | "ambiguous" | "unresolved" | "observed";
    resolver?: { id: string; version: string; strategy: string };
    candidateTargets?: string[];
  };
  confidence: "high" | "medium" | "low";
}

export interface SemanticGraph {
  schemaVersion: 1;
  generatedAt: string;
  generator: "semantic-evidence-layer";
  repository: { id: string; name: string; root: string; revision?: string };
  nodes: SemanticNode[];
  edges: SemanticEdge[];
  unresolved: Array<{
    category: string; source?: string; detail: string; path?: string; line?: number;
    resolution?: "ambiguous" | "unresolved";
    confidence?: "high" | "medium" | "low";
    resolver?: { id: string; version: string; strategy: string };
    candidateTargets?: string[];
  }>;
  coverage: {
    inventoryFiles: number;
    inspectedFiles: number;
    skippedOversizeFiles: number;
    inventoryTruncated: boolean;
    externalEvidence: Record<string, {
      loaded: boolean; edges: number; error?: string; documents?: number; coveredFiles?: number; coveredPaths?: string[];
      files?: number; declarations?: number; virtualCalls?: number;
      virtualCallCandidateEdges?: number; unresolvedVirtualCalls?: number;
      occurrences?: number; boundReferences?: number; unresolvedReferences?: number;
      revisionStatus?: "matched" | "mismatch" | "index-missing" | "repository-unavailable";
      authoritativeFiles?: number; suppressedInferredEdges?: number;
    }>;
    runtimeSpans: number;
    compilerLspEdges: number;
    evidenceCounts: Record<string, number>;
  };
  platforms: PlatformDetection[];
  cobolFindings: Array<{ id: string; program: string; kind: "data-item" | "condition-name" | "branch-condition" | "business-action"; name: string; detail: string; source: { path: string; line: number }; confidence: "low" | "medium"; reviewStatus: "candidate" }>;
  stats: {
    nodes: number;
    edges: number;
    nodesByKind: Record<string, number>;
    edgesByType: Record<string, number>;
    edgesByEvidence: Record<string, number>;
  };
}

interface Endpoint {
  kind?: string;
  name?: string;
  file?: string;
  symbol?: string;
  usr?: string;
  repositoryId?: string;
  repositoryUrl?: string;
  line?: number;
}

interface ImportedEdge {
  source?: Endpoint;
  target?: Endpoint;
  from?: Endpoint;
  to?: Endpoint;
  type?: string;
  relation?: string;
  line?: number;
  location?: { file?: string; path?: string; line?: number };
  confidence?: "high" | "medium" | "low";
  detail?: string;
  resolution?: "resolved" | "syntactic" | "inferred" | "ambiguous" | "unresolved" | "observed";
  resolver?: { id: string; version: string; strategy: string };
  candidateTargets?: string[];
}

interface ImportedEvidence {
  schemaVersion?: number;
  producer?: string;
  revision?: string;
  edges?: ImportedEdge[];
}

interface RuntimeSpan {
  spanId?: string;
  parentSpanId?: string;
  name?: string;
  attributes?: unknown;
  resource?: unknown;
}

const NODE_KINDS = new Set<SemanticNodeKind>([
  "repository", "file", "symbol", "service", "package", "table", "database",
  "file_resource", "queue", "job", "program", "copybook", "external",
  "screen", "transaction", "pcb", "ims_segment",
]);

const RELATION_ALIASES: Record<string, SemanticRelationType> = {
  call: "calls", calls: "calls", runtime_call: "calls", references: "references",
  reference: "references", refers_to: "references", inherits: "inherits",
  extends: "inherits", implements: "implements", depends_on: "depends_on",
  dependency: "depends_on", reads: "reads_data", read: "reads_data",
  reads_data: "reads_data", selects_from: "reads_data", writes: "writes_data",
  write: "writes_data", writes_data: "writes_data", inserts_into: "writes_data",
  updates: "writes_data", deletes_from: "writes_data", reads_file: "reads_file",
  writes_file: "writes_file", publishes: "publishes", publish: "publishes",
  produces: "publishes", sends_to: "publishes", subscribes: "subscribes",
  subscribe: "subscribes", consumes: "subscribes", receives_from: "subscribes",
  invokes: "invokes", invokes_program: "invokes", copies: "copies",
  copy: "copies", performs: "performs", schedules: "schedules",
  triggers: "triggers", contains: "contains",
};

const DEFAULT_SEMANTIC_RESOLVERS: Record<SemanticEvidenceKind, {
  id: string;
  version: string;
  resolution: NonNullable<SemanticEdge["evidence"]["resolution"]>;
}> = {
  "tree-sitter-syntax": { id: "tree-sitter-ast", version: "1.0.0", resolution: "syntactic" },
  compiler: { id: "compiler-evidence-importer", version: "1.0.0", resolution: "resolved" },
  lsp: { id: "lsp-evidence-importer", version: "1.0.0", resolution: "resolved" },
  runtime: { id: "opentelemetry-runtime-evidence", version: "1.0.0", resolution: "observed" },
  "static-pattern": { id: "static-pattern-resolver", version: "1.0.0", resolution: "inferred" },
  "build-manifest": { id: "build-manifest-resolver", version: "1.0.0", resolution: "resolved" },
  "cross-repository": { id: "cross-repository-evidence-importer", version: "1.0.0", resolution: "inferred" },
  cobol: { id: "cobol-static-resolver", version: "1.0.0", resolution: "inferred" },
  jcl: { id: "jcl-static-resolver", version: "1.0.0", resolution: "inferred" },
};

export interface SemanticGraphBuildOptions {
  /** 供测试或受控调用方显式提供当前 Git revision；未提供时从仓库读取。 */
  repositoryRevision?: string;
}

function readGitRevision(root: string): Promise<string | undefined> {
  return new Promise((resolveRevision) => {
    execFile("git", ["-C", root, "rev-parse", "HEAD"], {
      timeout: 3_000, maxBuffer: 1_024, windowsHide: true,
    }, (error, stdout) => {
      const revision = error ? "" : String(stdout ?? "").trim().toLowerCase();
      resolveRevision(/^[a-f0-9]{7,64}$/.test(revision) ? revision : undefined);
    });
  });
}

export function scipRevisionMatches(indexRevision: string | undefined, repositoryRevision: string | undefined): boolean {
  if (!indexRevision || !repositoryRevision) return false;
  const normalize = (value: string): string => value.trim().toLowerCase().replace(/^git[:/]/, "");
  const index = normalize(indexRevision);
  const repository = normalize(repositoryRevision);
  if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(index) || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(repository)) return false;
  return index === repository;
}

function stableId(kind: string, value: string): string {
  return kind + "_" + createHash("sha256").update(kind + ":" + value).digest("hex").slice(0, 24);
}

function cleanName(value: string): string {
  return value.trim().replace(/^(["'\[])+|(["'\]])+$/g, "").replace(/\s+/g, " ").slice(0, 512);
}

function normalizedRelativePath(value: string): string | undefined {
  const normalized = value.replace(/\\/g, "/").replace(/^\.\/+/, "");
  if (!normalized || isAbsolute(normalized) || normalized.split("/").some((part) => part === "..")) return undefined;
  return normalized;
}

function lineAt(source: string, offset: number): number {
  let line = 1;
  for (let index = 0; index < offset; index += 1) if (source.charCodeAt(index) === 10) line += 1;
  return line;
}

function stringValue(value: unknown): string | undefined {
  if (typeof value === "string" && value.trim()) return value.trim();
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    for (const key of ["stringValue", "string_value", "intValue", "int_value", "boolValue", "bool_value",
      "doubleValue", "double_value", "value"]) {
      const nested = record[key];
      if (typeof nested === "string" || typeof nested === "number" || typeof nested === "boolean") {
        return String(nested);
      }
    }
  }
  return undefined;
}

function attributesToRecord(value: unknown): Record<string, string> {
  const result: Record<string, string> = {};
  if (Array.isArray(value)) {
    for (const item of value) {
      if (!item || typeof item !== "object") continue;
      const entry = item as Record<string, unknown>;
      if (typeof entry.key !== "string") continue;
      const resolved = stringValue(entry.value);
      if (resolved !== undefined) result[entry.key] = resolved;
    }
  } else if (value && typeof value === "object") {
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      const resolved = stringValue(item);
      if (resolved !== undefined) result[key] = resolved;
    }
  }
  return result;
}

function endpointObject(value: unknown): Endpoint | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const raw = value as Record<string, unknown>;
  const endpoint: Endpoint = {};
  for (const key of ["kind", "name", "file", "symbol", "usr", "repositoryId", "repositoryUrl"] as const) {
    if (typeof raw[key] === "string" && raw[key].trim()) endpoint[key] = raw[key] as string;
  }
  if (typeof raw.line === "number" && Number.isInteger(raw.line) && raw.line > 0) endpoint.line = raw.line;
  return Object.keys(endpoint).length ? endpoint : undefined;
}

function relationType(value: string | undefined): SemanticRelationType | undefined {
  if (!value) return undefined;
  const key = value.toLowerCase().replace(/[ -]/g, "_");
  return Object.prototype.hasOwnProperty.call(RELATION_ALIASES, key) ? RELATION_ALIASES[key] : undefined;
}

function addCounts(target: Record<string, number>, key: string): void {
  target[key] = (target[key] ?? 0) + 1;
}

function isCobol(file: ScannedFile): boolean {
  return [".cbl", ".cob", ".cpy", ".cobol"].includes(file.extension);
}

function isJcl(file: ScannedFile): boolean {
  return [".jcl", ".proc", ".prc"].includes(file.extension);
}

const LOGICAL_NODE_KINDS = new Set<SemanticNodeKind>([
  "service", "package", "table", "database", "file_resource", "queue", "job", "program", "copybook", "external",
  "screen", "transaction", "pcb", "ims_segment",
]);
const UPPERCASE_IDENTITY_KINDS = new Set<SemanticNodeKind>([
  "table", "database", "file_resource", "queue", "job", "program", "copybook",
  "screen", "transaction", "pcb", "ims_segment",
]);
const SQL_RESERVED_WORDS = new Set([
  "SELECT", "VALUES", "SET", "WHERE", "ON", "AS", "TABLE", "INDEX", "VIEW",
  "FROM", "JOIN", "INTO", "UPDATE", "DELETE", "INSERT", "CREATE", "ALTER", "DROP",
  "UNION", "ALL", "DISTINCT", "CASE", "WHEN", "THEN", "ELSE", "END", "AND", "OR",
  "NOT", "NULL", "WITH", "USING", "PRIMARY", "FOREIGN", "KEY", "CHECK", "DEFAULT",
  "CONSTRAINT", "GRANT", "REVOKE", "COMMIT", "ROLLBACK", "PROCEDURE", "FUNCTION",
  "TRIGGER", "DATABASE", "SCHEMA",
]);

type NamedNodeAdder = (
  kind: SemanticNodeKind,
  name: string,
  source?: SemanticNode["source"],
  attributes?: SemanticNode["attributes"],
  definition?: boolean,
) => string;

function sqlReferences(
  content: string,
  path: string,
  sourceId: string,
  addNamedNode: NamedNodeAdder,
  addEdge: (source: string, target: string, type: SemanticRelationType, evidence: SemanticEdge["evidence"], confidence: SemanticEdge["confidence"]) => void,
  kind: SemanticEvidenceKind,
  baseLine = 1,
): void {
  const pattern = /\b(CREATE\s+TABLE|ALTER\s+TABLE|DECLARE|FROM|JOIN|INTO|UPDATE|REFERENCES)\s+([A-Za-z0-9_$."-]+(?:\.[A-Za-z0-9_$."-]+)*)/gi;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(content)) !== null) {
    const rawKeyword = (match[1] ?? "").toUpperCase();
    const keyword = rawKeyword.startsWith("CREATE") ? "CREATE"
      : rawKeyword.startsWith("ALTER") ? "ALTER" : rawKeyword;
    const tableName = cleanName(match[2] ?? "").replace(/["\[\]]/g, "");
    if (!tableName || tableName.startsWith(":") || SQL_RESERVED_WORDS.has(tableName.toUpperCase())) continue;
    if (/^[0-9]+$/.test(tableName)) continue;
    // COBOL 主机变量与字段名通常含连字符；未加引号的 SQL 表名不会这样书写。
    if (tableName.includes("-") && !tableName.includes(".")) continue;
    const line = baseLine + lineAt(content, match.index) - 1;
    if (keyword === "CREATE" || keyword === "ALTER" || keyword === "DECLARE") {
      addNamedNode("table", tableName, { path, line }, { inferredFrom: "sql" }, true);
      continue;
    }
    if (keyword === "REFERENCES") {
      const target = addNamedNode("table", tableName, { path, line }, { inferredFrom: "sql" });
      addEdge(sourceId, target, "depends_on",
        { kind, path, line, detail: "REFERENCES " + tableName }, kind === "static-pattern" ? "medium" : "high");
      continue;
    }
    const context = content.slice(Math.max(0, match.index - 180), match.index).toUpperCase();
    const isWrite = keyword === "INTO" || keyword === "UPDATE" ||
      (keyword === "FROM" && /\bDELETE\s*$/.test(context.slice(-32)));
    const target = addNamedNode("table", tableName, { path, line }, { inferredFrom: "sql" });
    addEdge(sourceId, target, isWrite ? "writes_data" : "reads_data",
      { kind, path, line, detail: keyword + " " + tableName }, kind === "static-pattern" ? "medium" : "high");
  }
}

function stripCobolLine(line: string): string | undefined {
  if (line.length >= 7 && /^[ 0-9]{6}$/.test(line.slice(0, 6))) {
    const indicator = line[6];
    if (indicator === "*" || indicator === "/" || indicator === "D" || indicator === "d") return undefined;
    return line.slice(7);
  }
  if (/^\s*(\*>|\/\*|\*)/.test(line)) return undefined;
  return line;
}


interface JclRecord {
  name: string;
  operation: string;
  operand: string;
  line: number;
}

function parseJclRecords(content: string): JclRecord[] {
  const records: JclRecord[] = [];
  let active: JclRecord | undefined;
  const flush = (): void => { if (active) records.push(active); active = undefined; };
  for (const [index, raw] of content.split(/\r?\n/).entries()) {
    if (/^\/\//.test(raw) && /^\s*\/\//.test(raw) && /^\/\//.test(raw.slice(0, 2)) &&
        /^\s*\/\//.test(raw) && /^\/\/\*/.test(raw)) continue;
    const named = /^\/\/([A-Z0-9#$@-]{1,8})\s+(JOB|EXEC|DD|PROC|SET|PEND)\b(.*)$/i.exec(raw);
    if (named?.[1] && named[2]) {
      flush();
      active = { name: named[1], operation: named[2].toUpperCase(), operand: named[3] ?? "", line: index + 1 };
      continue;
    }
    const continuation = /^\/\/\s+(.*)$/.exec(raw);
    if (continuation && active) active.operand += " " + (continuation[1] ?? "").trim();
  }
  flush();
  return records;
}

function expandJclSymbols(value: string, symbols: Map<string, string>): string {
  return value.replace(/&([A-Z0-9#$@]+)\.?/gi, (whole, name: string) =>
    symbols.get(name.toUpperCase()) ?? whole);
}

interface CobolDataDeclaration {
  level: number;
  name: string;
  line: number;
  picture?: string;
  usage?: string;
  redefines?: string;
  occurs?: string;
}

/**
 * Extract physical-line COBOL data declarations for evidence navigation.
 * Continuations, COPY REPLACING, level-66 RENAMES and compiler storage layout
 * are deliberately not expanded by this lightweight pass.
 */
function parseCobolDataDeclarations(content: string): CobolDataDeclaration[] {
  const result: CobolDataDeclaration[] = [];
  for (const [index, raw] of content.split(/\r?\n/).entries()) {
    const statement = stripCobolLine(raw);
    if (!statement) continue;
    const match = /^\s*(01|0[2-9]|[1-4][0-9]|66|77|78|88)\s+([A-Z0-9-]+)\b(.*)$/i.exec(statement);
    if (!match?.[1] || !match[2]) continue;
    const level = Number(match[1]);
    const name = match[2].toUpperCase();
    const clause = (match[3] ?? "").trim();
    const picture = /\bPIC(?:TURE)?\s+(?:IS\s+)?([A-Z0-9()VSPX,+-]+)/i.exec(clause)?.[1];
    const usage = /\bUSAGE\s+(?:IS\s+)?(COMP-3|COMP-5|COMP|BINARY|DISPLAY|PACKED-DECIMAL|INDEX|POINTER)/i.exec(clause)?.[1];
    const redefines = /\bREDEFINES\s+([A-Z0-9-]+)/i.exec(clause)?.[1];
    const occurs = /\bOCCURS\s+([0-9]+(?:\s+TO\s+[0-9]+)?)/i.exec(clause)?.[1];
    result.push({
      level, name, line: index + 1,
      ...(picture ? { picture: picture.toUpperCase() } : {}),
      ...(usage ? { usage: usage.toUpperCase() } : {}),
      ...(redefines ? { redefines: redefines.toUpperCase() } : {}),
      ...(occurs ? { occurs: occurs.toUpperCase() } : {}),
    });
  }
  return result;
}

const COBOL_LITERAL_WORDS = new Set([
  "ZERO", "ZEROS", "ZEROES", "SPACE", "SPACES", "QUOTE", "QUOTES",
  "HIGH-VALUE", "HIGH-VALUES", "LOW-VALUE", "LOW-VALUES",
  "TRUE", "FALSE", "NULL", "NULLS",
]);

function parseCobolSelects(content: string): Array<{ name: string; target: string; line: number }> {
  const results: Array<{ name: string; target: string; line: number }> = [];
  let active: { text: string; line: number } | undefined;
  const flush = (): void => {
    if (!active) return;
    const name = /\bSELECT\s+([A-Z0-9-]+)/i.exec(active.text)?.[1];
    const target = /\bASSIGN\s+TO\s+['"]?([A-Z0-9_.$#@/-]+)/i.exec(active.text)?.[1];
    if (name && target) results.push({ name, target, line: active.line });
    active = undefined;
  };
  for (const [index, raw] of content.split(/\r?\n/).entries()) {
    const statement = stripCobolLine(raw);
    if (!statement) continue;
    if (/^\s*SELECT\b/i.test(statement)) {
      flush();
      active = { text: statement, line: index + 1 };
    } else if (active) active.text += " " + statement.trim();
    if (active && /\.\s*$/.test(statement)) flush();
  }
  flush();
  return results;
}

function parseMacroOperands(line: string): Record<string, string> {
  const result: Record<string, string> = {};
  for (const match of line.matchAll(/([A-Z0-9#$@-]+)\s*=\s*(\([^)]*\)|'[^']*'|"[^"]*"|[^,\s]+)/gi)) {
    if (match[1] && match[2]) result[match[1].toUpperCase()] = cleanName(match[2]);
  }
  return result;
}

function parseCsdAttributes(content: string): Record<string, string> {
  const attributes: Record<string, string> = {};
  for (const match of content.matchAll(/([A-Z0-9#$@-]+)\s*\(\s*([^)]*)\s*\)/gi)) {
    if (match[1] && match[2]) attributes[match[1].toUpperCase()] = cleanName(match[2]);
  }
  return attributes;
}

function parseCsdDefinitions(content: string): Array<{ type: string; name: string; body: string; line: number }> {
  const definitions: Array<{ type: string; name: string; body: string; line: number }> = [];
  let active: { type: string; name: string; body: string; line: number } | undefined;
  const flush = (): void => { if (active) definitions.push(active); active = undefined; };
  for (const [index, line] of content.split(/\r?\n/).entries()) {
    const define = /^\s*DEFINE\s+(MAPSET|PROGRAM|TRANSACTION|FILE|DB2ENTRY|DB2TRAN)\s*\(\s*([^)]+)\)/i.exec(line);
    if (define?.[1] && define[2]) {
      flush();
      active = { type: define[1].toUpperCase(), name: cleanName(define[2]), body: line, line: index + 1 };
    } else if (active && !/^\s*(?:\*|\/\/)/.test(line)) active.body += " " + line.trim();
  }
  flush();
  return definitions;
}

function allRuntimeSpans(payload: unknown): RuntimeSpan[] {
  if (!payload || typeof payload !== "object") return [];
  const record = payload as Record<string, unknown>;
  if (Array.isArray(record.spans)) return record.spans as RuntimeSpan[];
  const result: RuntimeSpan[] = [];
  if (Array.isArray(record.resourceSpans)) {
    for (const resourceSpan of record.resourceSpans) {
      if (!resourceSpan || typeof resourceSpan !== "object") continue;
      const rs = resourceSpan as Record<string, unknown>;
      const resource = rs.resource;
      if (!Array.isArray(rs.scopeSpans)) continue;
      for (const scope of rs.scopeSpans) {
        if (!scope || typeof scope !== "object") continue;
        const spans = (scope as Record<string, unknown>).spans;
        if (Array.isArray(spans)) {
          for (const span of spans) {
            if (span && typeof span === "object") result.push({ ...(span as RuntimeSpan), resource });
          }
        }
      }
    }
  }
  return result;
}

/**
 * 构建保留来源的语义证据叠加层。编译器 / LSP 快照和 OTLP 轨迹
 * 作为外部证据导入；源码模式提取明确标记为启发式结果。
 */
export async function buildSemanticGraph(
  rootPath: string,
  snapshot: DiscoverySnapshot,
  ast: AstSnapshot,
  evidenceDirectory = ".legacy-modernization/semantic-evidence",
  options: SemanticGraphBuildOptions = {},
): Promise<SemanticGraph> {
  const root = resolve(rootPath);
  const repositoryRevision = options.repositoryRevision ?? await readGitRevision(root);
  const repositoryName = basename(root);
  const repositoryId = stableId("repository", repositoryName);
  const readSource = await createSafeRootFileReader(root);
  const nodes = new Map<string, SemanticNode>();
  const edges = new Map<string, SemanticEdge>();
  const unresolved: SemanticGraph["unresolved"] = [];
  const cobolFindings: SemanticGraph["cobolFindings"] = [];
  const externalEvidence: SemanticGraph["coverage"]["externalEvidence"] = {};
  const evidenceCounts: Record<string, number> = {};
  let inspectedFiles = 0;
  let skippedOversizeFiles = 0;
  let runtimeSpans = 0;
  let compilerLspEdges = 0;
  const scipAuthorityPaths = new Set<string>();

  const definedNodeIds = new Set<string>();
  const addNode = (
    kind: SemanticNodeKind,
    name: string,
    repoId = repositoryId,
    source?: SemanticNode["source"],
    attributes?: SemanticNode["attributes"],
    definition = false,
  ): string => {
    const safeName = cleanName(name);
    const symbolIdentity = kind === "symbol" && typeof attributes?.usr === "string" ? "usr:" + attributes.usr : undefined;
    const logicalIdentity = LOGICAL_NODE_KINDS.has(kind)
      ? (UPPERCASE_IDENTITY_KINDS.has(kind) ? safeName.toUpperCase() : safeName) : undefined;
    const identity = symbolIdentity ?? logicalIdentity ?? ((source?.path ?? "") + ":" + safeName);
    // 仓库节点按名称标识，保证根节点 ID 与 repository.id 一致；逻辑实体不包含引用位置。
    const id = kind === "repository"
      ? stableId("repository", safeName)
      : stableId(kind, repoId + ":" + identity);
    const previous = nodes.get(id);
    const previousIsDefinition = definedNodeIds.has(id);
    if (definition) definedNodeIds.add(id);
    const useNewSource = Boolean(source) && (!previous?.source || definition || !previousIsDefinition);
    const mergedSource = useNewSource ? source : previous?.source;
    const mergedAttributes = attributes || previous?.attributes
      ? { ...(previous?.attributes ?? {}), ...(attributes ?? {}) } : undefined;
    nodes.set(id, {
      id, kind,
      name: previous && !definition ? previous.name : safeName,
      repositoryId: repoId,
      ...(mergedSource ? { source: mergedSource } : {}),
      ...(mergedAttributes ? { attributes: mergedAttributes } : {}),
    });
    return id;
  };

  const addFile = (path: string): string => addNode("file", path, repositoryId, { path });
  const addEdge = (
    source: string,
    target: string,
    type: SemanticRelationType,
    evidence: SemanticEdge["evidence"],
    confidence: SemanticEdge["confidence"] = "medium",
  ): void => {
    if (!nodes.has(source) || !nodes.has(target)) return;
    const fallback = DEFAULT_SEMANTIC_RESOLVERS[evidence.kind];
    const normalizedEvidence: SemanticEdge["evidence"] = {
      ...evidence,
      resolution: evidence.resolution ?? fallback.resolution,
      resolver: evidence.resolver ?? {
        id: fallback.id,
        version: fallback.version,
        strategy: type + "-relation",
      },
    };
    const key = [source, target, type, normalizedEvidence.kind, normalizedEvidence.path ?? "",
      normalizedEvidence.line ?? 0, normalizedEvidence.artifact ?? "", normalizedEvidence.revision ?? "",
      normalizedEvidence.resolution ?? "", normalizedEvidence.resolver?.id ?? "",
      normalizedEvidence.resolver?.version ?? "", normalizedEvidence.resolver?.strategy ?? "", confidence].join(":");
    const id = stableId("semantic_edge", key);
    if (!edges.has(id)) {
      edges.set(id, { id, source, target, type, evidence: normalizedEvidence, confidence });
      addCounts(evidenceCounts, normalizedEvidence.kind);
    }
  };

  const rootNode = addNode("repository", repositoryName, repositoryId, undefined, { root }, true);
  const addNamedNode: NamedNodeAdder = (
    kind,
    name,
    source?: SemanticNode["source"],
    attributes?: SemanticNode["attributes"],
    definition = false,
  ): string => addNode(kind, name, repositoryId, source, attributes, definition);

  // 保留 Tree-sitter 调用点作为语法证据，不得重新标记为已解析调用。
  for (const file of ast.files) {
    const fileId = addFile(file.path);
    for (const call of file.calls) {
      const symbolId = addNamedNode("symbol", call.owner ? call.owner + "::" + call.callee : call.callee,
        { path: file.path, line: call.line });
      addEdge(fileId, symbolId, "references",
        { kind: "tree-sitter-syntax", path: file.path, line: call.line,
          detail: "Syntactic call expression; target identity is not compiler-resolved." }, "low");
    }
  }

  const readLocalFile = async (path: string): Promise<string | undefined> => {
    const absolutePath = resolve(root, path);
    const rel = relative(root, absolutePath);
    if (isAbsolute(rel) || rel === ".." || rel.startsWith(".." + sep)) return undefined;
    try {
      const data = await readSource(path, 512 * 1024);
      if (data.includes(0)) return undefined;
      return data.toString("utf8");
    } catch { return undefined; }
  };

  // 在分析调用点之前建立仓库级 PROC 定义索引；只收录当前扫描清单内可安全读取的 JCL 资产。
  const jclProcDefinitions = new Map<string, Array<{ path: string; line: number }>>();
  const jclSourceCache = new Map<string, string>();
  for (const candidate of snapshot.files) {
    if (![".jcl", ".proc", ".prc"].includes(candidate.extension.toLowerCase())) continue;
    const source = await readLocalFile(candidate.path);
    if (source === undefined) continue;
    jclSourceCache.set(candidate.path, source);
    for (const record of parseJclRecords(source)) {
      if (record.operation !== "PROC") continue;
      const key = record.name.toUpperCase();
      const definitions = jclProcDefinitions.get(key) ?? [];
      definitions.push({ path: candidate.path, line: record.line });
      jclProcDefinitions.set(key, definitions);
    }
  }
  for (const definitions of jclProcDefinitions.values()) {
    definitions.sort((left, right) => left.path.localeCompare(right.path) || left.line - right.line);
  }

  for (const file of snapshot.files) {
    const extension = file.extension.toLowerCase();
    const fileName = basename(file.path).toLowerCase();
    const semanticCandidate = [".c", ".h", ".cc", ".cpp", ".hpp", ".sql", ".ddl", ".yaml", ".yml", ".json",
      ".xml", ".sh", ".bash", ".cbl", ".cob", ".cpy", ".cobol", ".jcl", ".proc", ".prc",
      ".bms", ".csd", ".psb", ".dbd", ".dcl", ".ctl", ".ini", ".cfg",
      ".conf", ".properties", ".toml"].includes(extension) || fileName === ".gitmodules" ||
      ["C++", "C", "SQL"].includes(file.language);
    if (!semanticCandidate) continue;

    if (file.sizeBytes > 512 * 1024) { skippedOversizeFiles += 1; continue; }
    const content = jclSourceCache.get(file.path) ?? await readLocalFile(file.path);
    if (content === undefined) {
      unresolved.push({ category: "source-unavailable", source: file.path,
        detail: "File could not be safely read or exceeded the semantic evidence size cap.", path: file.path });
      continue;
    }
    inspectedFiles += 1;
    const fileId = addFile(file.path);

    // 仅对 SQL / DDL 文件做整文件 SQL 模式提取；COBOL 只在 EXEC SQL 块内提取，
    // 避免把 DISPLAY 文本、MOVE 语句和自然语言注释误判为表引用。
    if (extension === ".sql" || extension === ".ddl" || extension === ".dcl") {
      sqlReferences(content, file.path, fileId, addNamedNode, addEdge, "static-pattern");
    }

    if ([".c", ".h", ".cc", ".cpp", ".hpp"].includes(extension)) {
      const fileLines = content.split(/\r?\n/);
      for (let index = 0; index < fileLines.length; index += 1) {
        const lineText = fileLines[index] ?? "";
        const lineNumber = index + 1;
        const io = /\b(fopen|fopen_s|ifstream|ofstream|CreateFileA|CreateFileW|open)\s*(?:<[^>]+>)?\s*\([^;\n]*?["']([^"']+)["']/i.exec(lineText) ??
          /\b(ifstream|ofstream|fstream)\s+[\w:]+\s*\(\s*["']([^"']+)["']/i.exec(lineText);
        if (io?.[2]) {
          const op = (io[1] ?? "").toLowerCase();
          const target = addNamedNode("file_resource", io[2], { path: file.path, line: lineNumber });
          const writes = op.includes("ofstream") || (op.startsWith("fopen") && /\b(w|a|wb|ab)\b/.test(lineText)) ||
            /\b(?:write|create|truncate)\b/i.test(lineText);
          addEdge(fileId, target, writes ? "writes_file" : "reads_file",
            { kind: "static-pattern", path: file.path, line: lineNumber,
              detail: io[1] + " with a literal path" }, "medium");
        }

        const queue = /\b(publish|produce|enqueue|basic_publish|subscribe|consume|dequeue|poll)\s*\([^;\n]*?["']([^"']+)["']/i.exec(lineText);
        if (queue?.[2]) {
          const operation = (queue[1] ?? "").toLowerCase();
          const publishes = /publish|produce|enqueue|basic_publish/.test(operation);
          const target = addNamedNode("queue", queue[2], { path: file.path, line: lineNumber });
          addEdge(fileId, target, publishes ? "publishes" : "subscribes",
            { kind: "static-pattern", path: file.path, line: lineNumber,
              detail: queue[1] + " with a literal destination" }, "low");
        }
      }
    }

    if (isCobol(file)) {
      const programMatch = /\bPROGRAM-ID\s*\.\s*['"]?([A-Z0-9-]+)/i.exec(content);
      const programName = cleanName(programMatch?.[1] ?? basename(file.path).replace(/\.[^.]+$/, ""));
      const isCopybook = extension === ".cpy";
      const programId = addNamedNode(isCopybook ? "copybook" : "program", programName, { path: file.path,
        ...(programMatch ? { line: lineAt(content, programMatch.index) } : {}) }, undefined, true);

      const dataItemIdsByName = new Map<string, string[]>();
      const dataStack: Array<{ level: number; id?: string; qualifiedName: string }> = [];
      for (const declaration of parseCobolDataDeclarations(content)) {
        const { level, name, line } = declaration;
        if (level === 66) {
          unresolved.push({
            category: "cobol-data-layout", source: programName,
            detail: "66-level RENAMES data layout is not expanded into field lineage.",
            path: file.path, line,
          });
          continue;
        }
        if (level >= 1 && level <= 49) {
          while (dataStack.length && dataStack[dataStack.length - 1]!.level >= level) dataStack.pop();
        }
        const parent = [...dataStack].reverse().find((entry) => Boolean(entry.id));
        const standalone = level === 77 || level === 78;
        const qualifiedParent = standalone ? undefined : parent;
        const parentId = level === 88 ? parent?.id : standalone ? undefined : parent?.id;
        if (level === 88 && !parentId) {
          unresolved.push({
            category: "cobol-data-layout", source: programName,
            detail: "88-level condition name has no unambiguous preceding data item.",
            path: file.path, line,
          });
        }
        const qualifiedName = [qualifiedParent?.qualifiedName ?? programName, name].join("::");
        let itemId: string | undefined;
        if (name !== "FILLER") {
          const symbolKind = level === 88 ? "condition-name" : level === 78 ? "constant" : "data-item";
          itemId = addNamedNode("symbol", qualifiedName, { path: file.path, line }, {
            language: "COBOL", symbolKind, dataLevel: level,
            ...(declaration.picture ? { picture: declaration.picture } : {}),
            ...(declaration.usage ? { usage: declaration.usage } : {}),
            ...(declaration.redefines ? { redefines: declaration.redefines } : {}),
            ...(declaration.occurs ? { occurs: declaration.occurs } : {}),
          }, true);
          const ids = dataItemIdsByName.get(name) ?? [];
          ids.push(itemId);
          dataItemIdsByName.set(name, ids);
          addEdge(parentId ?? programId, itemId, "contains", {
            kind: "cobol", path: file.path, line,
            detail: level === 88
              ? "COBOL 88-level condition name belongs to the preceding data item."
              : "COBOL data declaration hierarchy; syntactic declaration only, not runtime storage proof.",
          }, "medium");
        }
        if (level >= 1 && level <= 49) {
          dataStack.push({ level, ...(itemId ? { id: itemId } : {}), qualifiedName });
        } else if (level === 77 || level === 78) {
          dataStack.length = 0;
        }
      }

      const resolveCobolDataItem = (name: string, line: number, role: string): string | undefined => {
        const candidates = dataItemIdsByName.get(name.toUpperCase()) ?? [];
        if (candidates.length === 1) return candidates[0];
        unresolved.push({
          category: "cobol-data-reference", source: programName,
          detail: candidates.length
            ? role + " '" + name + "' matches multiple declarations; no scope-qualified binding was attempted."
            : role + " '" + name + "' has no declaration in this source file; COPY/alias/runtime resolution is required.",
          path: file.path, line,
        });
        return undefined;
      };
      const emitCobolRead = (id: string, line: number, detail: string): void => {
        addEdge(programId, id, "reads_data", { kind: "cobol", path: file.path, line, detail }, "medium");
      };
      const emitCobolWrite = (id: string, line: number, detail: string): void => {
        addEdge(programId, id, "writes_data", { kind: "cobol", path: file.path, line, detail }, "medium");
      };
      const emitCobolFlow = (sourceId: string, targetId: string, line: number, operation: string): void => {
        addEdge(sourceId, targetId, "data_flow", {
          kind: "cobol", path: file.path, line,
          detail: operation + " data-flow candidate; unique same-file identifier binding only, no runtime value or cross-procedure propagation.",
        }, "medium");
      };

      const uniqueCobolIdentifiers = new Set([...dataItemIdsByName.entries()]
        .filter(([, ids]) => ids.length === 1).map(([name]) => name));
      const dynamicCobolCalls = new Map(analyzeCobolDynamicCalls(content, uniqueCobolIdentifiers)
        .map((item) => [item.line, item]));
      const lines = content.split(/\r?\n/);
      let inExecSql = false;
      let execSql = "";
      let execSqlLine = 0;
      let inProcedureDivision = false;
      for (let index = 0; index < lines.length; index += 1) {
        const statement = stripCobolLine(lines[index] ?? "");
        if (!statement) continue;
        const lineNumber = index + 1;
        if (/^\s*PROCEDURE\s+DIVISION\b/i.test(statement)) {
          inProcedureDivision = true;
          continue;
        }
        const findingBase = {
          program: programName, source: { path: file.path, line: lineNumber },
          confidence: "low" as const, reviewStatus: "candidate" as const,
        };
        const startsExecSql = /\bEXEC\s+SQL\b/i.test(statement);
        const startsExecBlock = /\bEXEC\s+(?:SQL|CICS|DLI)\b/i.test(statement);
        const wasInExecSql = inExecSql;
        if (startsExecSql) { inExecSql = true; execSql = statement; execSqlLine = lineNumber; }
        else if (inExecSql) execSql += "\n" + statement;
        if (inExecSql && /\bEND-EXEC\b/i.test(statement)) {
          sqlReferences(execSql, file.path, programId, addNamedNode, addEdge, "cobol", execSqlLine);
          inExecSql = false; execSql = "";
        }
        const insideExecBlock = wasInExecSql || startsExecBlock;
        if (!insideExecBlock && inProcedureDivision) {
          const move = /^\s*MOVE\s+(.+?)\s+TO\s+(.+?)\s*\.?\s*$/i.exec(statement);
          if (move?.[1] && move[2]) {
            const sourceOperand = move[1].trim();
            const sourceName = /^([A-Z][A-Z0-9-]*)$/i.exec(sourceOperand)?.[1];
            const targetNames = move[2].replace(/\.$/, "").trim().split(/\s+/);
            const validTargets = targetNames.length > 0 && targetNames.every((item) => /^[A-Z][A-Z0-9-]*$/i.test(item));
            if (validTargets) {
              let sourceId: string | undefined;
              if (sourceName && !COBOL_LITERAL_WORDS.has(sourceName.toUpperCase())) {
                sourceId = resolveCobolDataItem(sourceName, lineNumber, "MOVE source");
              } else if (!sourceName && !/^['"].*['"]$/.test(sourceOperand) &&
                  !/^[-+]?\d+(?:\.\d+)?$/.test(sourceOperand)) {
                unresolved.push({
                  category: "cobol-data-expression", source: programName,
                  detail: "MOVE source is a compound expression or reference modification and was not expanded.",
                  path: file.path, line: lineNumber,
                });
              }
              if (sourceId) emitCobolRead(sourceId, lineNumber, "COBOL MOVE source operand read.");
              for (const targetName of targetNames) {
                const targetId = resolveCobolDataItem(targetName, lineNumber, "MOVE target");
                if (!targetId) continue;
                emitCobolWrite(targetId, lineNumber, "COBOL MOVE target operand write.");
                if (sourceId) emitCobolFlow(sourceId, targetId, lineNumber, "COBOL MOVE");
              }
            } else {
              unresolved.push({
                category: "cobol-data-expression", source: programName,
                detail: "MOVE has multiple or qualified receivers outside the supported simple-identifier subset.",
                path: file.path, line: lineNumber,
              });
            }
          }

          const compute = /^\s*COMPUTE\s+([A-Z][A-Z0-9-]*)\s*=\s*(.+?)\s*\.?\s*$/i.exec(statement);
          if (compute?.[1] && compute[2]) {
            const targetId = resolveCobolDataItem(compute[1], lineNumber, "COMPUTE target");
            if (targetId) emitCobolWrite(targetId, lineNumber, "COBOL COMPUTE target write.");
            const operands = [...new Set(compute[2].match(/[A-Z][A-Z0-9-]*/gi) ?? [])]
              .filter((name) => !COBOL_LITERAL_WORDS.has(name.toUpperCase()));
            for (const operand of operands) {
              const sourceId = resolveCobolDataItem(operand, lineNumber, "COMPUTE operand");
              if (!sourceId) continue;
              emitCobolRead(sourceId, lineNumber, "COBOL COMPUTE source operand read.");
              if (targetId) emitCobolFlow(sourceId, targetId, lineNumber, "COBOL COMPUTE");
            }
          }

          const arithmetic = /^\s*(ADD|SUBTRACT|MULTIPLY|DIVIDE)\s+([A-Z][A-Z0-9-]*)\s+(TO|FROM|BY|INTO)\s+([A-Z][A-Z0-9-]*)\s*\.?\s*$/i.exec(statement);
          if (arithmetic?.[1] && arithmetic[2] && arithmetic[3] && arithmetic[4]) {
            const operation = arithmetic[1]!.toUpperCase();
            const sourceId = resolveCobolDataItem(arithmetic[2]!, lineNumber, operation + " source");
            const targetId = resolveCobolDataItem(arithmetic[4]!, lineNumber, operation + " target");
            if (sourceId) emitCobolRead(sourceId, lineNumber, "COBOL " + operation + " source operand read.");
            if (targetId) {
              emitCobolRead(targetId, lineNumber, "COBOL " + operation + " target prior-value read.");
              emitCobolWrite(targetId, lineNumber, "COBOL " + operation + " target write.");
            }
            if (sourceId && targetId) emitCobolFlow(sourceId, targetId, lineNumber, "COBOL " + operation);
          }

          const conditional = /^\s*(?:IF|EVALUATE)\s+([A-Z][A-Z0-9-]*)\b/i.exec(statement);
          if (conditional?.[1]) {
            const conditionId = resolveCobolDataItem(conditional[1], lineNumber, "condition");
            if (conditionId) emitCobolRead(conditionId, lineNumber, "COBOL condition operand read.");
          }
        }
        if (!insideExecBlock) {
          const conditionName = /^\s*88\s+([A-Z0-9-]+)\s+(?:VALUE|VALUES)\s+(.+)$/i.exec(statement);
          if (conditionName?.[1] && conditionName[2]) {
            cobolFindings.push({
              id: stableId("cobol_finding", file.path + ":" + lineNumber + ":" + conditionName[1]),
              ...findingBase, kind: "condition-name", name: conditionName[1],
              detail: "COBOL 88-level condition name with value condition: " + conditionName[2].trim(),
            });
          } else {
            // 仅记录记录级（01/77）数据项；02-49 字段级 PIC 声明属于数据布局，不列为业务规则候选。
            const dataItem = /^\s*(01|77)\s+([A-Z0-9-]+)\b(.*)$/i.exec(statement);
            if (dataItem?.[2] && dataItem[2].toUpperCase() !== "FILLER") {
              cobolFindings.push({
                id: stableId("cobol_finding", file.path + ":" + lineNumber + ":" + dataItem[2]),
                ...findingBase, kind: "data-item", name: dataItem[2],
                detail: ("COBOL record-level declaration " + dataItem[1] + " " + dataItem[2] + " " +
                  (dataItem[3] ?? "").trim()).trim(),
              });
            }
          }
          // 避免把 END-IF / END-EVALUATE 等结束标记误识别为条件分支。
          const branch = /(?:^|[^A-Z0-9-])\b(IF|WHEN|EVALUATE)\b\s+(.+)$/i.exec(statement);
          if (branch?.[1] && branch[2]?.trim()) {
            cobolFindings.push({
              id: stableId("cobol_finding", file.path + ":" + lineNumber + ":branch:" + branch[1]),
              ...findingBase, kind: "branch-condition", name: branch[1].toUpperCase(),
              detail: "COBOL control-flow condition candidate: " + branch[2].trim().slice(0, 400),
            });
          }
          // 纯 MOVE/SET 赋值噪声过高；只保留算术运算与持久化写操作作为业务动作候选。
          const action = /\b(COMPUTE|ADD|SUBTRACT|MULTIPLY|DIVIDE|WRITE|REWRITE|DELETE|SORT|MERGE)\b\s+(.+)$/i.exec(statement);
          if (action?.[1] && action[2]?.trim()) {
            cobolFindings.push({
              id: stableId("cobol_finding", file.path + ":" + lineNumber + ":action:" + action[1]),
              ...findingBase, kind: "business-action", name: action[1].toUpperCase(),
              detail: "COBOL state/data operation candidate: " + action[2].trim().slice(0, 400),
            });
          }
        }
        const mqCall = /\bCALL\s+(['"])(MQOPEN|MQPUT|MQGET|MQCLOSE|MQCONN|MQDISC|MQPUT1)\1/i.exec(statement);
        if (mqCall?.[2]) {
          const operation = mqCall[2].toUpperCase();
          const mqService = addNamedNode("service", "IBM MQ", { path: file.path, line: lineNumber },
            { serviceType: "message-queue" });
          addEdge(programId, mqService, "invokes",
            { kind: "cobol", path: file.path, line: lineNumber, detail: "IBM MQ API " + operation }, "medium");
          unresolved.push({ category: "mq-queue-binding", source: programName,
            detail: operation + " uses an MQ object handle; queue name requires data-flow or runtime evidence.",
            path: file.path, line: lineNumber });
        }
        const imsCall = /\bCALL\s+(['"])CBLTDLI\1/i.test(statement);
        if (imsCall) {
          const database = addNamedNode("database", "IMS", { path: file.path, line: lineNumber },
            { databaseType: "IMS" });
          const functionCode = /['"](GU|GN|GNP|ISRT|REPL|DLET)['"]/i.exec(statement)?.[1]?.toUpperCase();
          if (functionCode) {
            const writes = ["ISRT", "REPL", "DLET"].includes(functionCode);
            addEdge(programId, database, writes ? "writes_data" : "reads_data",
              { kind: "cobol", path: file.path, line: lineNumber,
                detail: "IMS DL/I " + functionCode }, "medium");
          } else {
            addEdge(programId, database, "invokes",
              { kind: "cobol", path: file.path, line: lineNumber, detail: "IMS DL/I CBLTDLI" }, "medium");
            unresolved.push({ category: "dynamic-ims-operation", source: programName,
              detail: "CBLTDLI function code is data-driven and requires data-flow or runtime evidence.",
              path: file.path, line: lineNumber });
          }
        }
        const call = /\bCALL\s+(['"])([^'"]+)\1/i.exec(statement);
        if (call?.[2] && !/^(?:MQOPEN|MQPUT|MQGET|MQCLOSE|MQCONN|MQDISC|MQPUT1|CBLTDLI)$/i.test(call[2])) {
          const target = addNamedNode("program", call[2], { path: file.path, line: lineNumber });
          addEdge(programId, target, "invokes",
            { kind: "cobol", path: file.path, line: lineNumber, detail: "COBOL CALL literal" }, "high");
        } else if (!call) {
          const dynamicCall = /\bCALL\s+([A-Z][A-Z0-9-]*)\b/i.exec(statement);
          if (dynamicCall?.[1]) {
            const resolution = dynamicCobolCalls.get(lineNumber);
            if (resolution?.status === "resolved" && resolution.targets.length === 1) {
              const target = addNamedNode("program", resolution.targets[0]!, { path: file.path, line: lineNumber });
              addEdge(programId, target, "invokes", {
                kind: "cobol", path: file.path, line: lineNumber,
                resolution: "inferred",
                resolver: { id: resolution.resolverId, version: resolution.resolverVersion, strategy: "same-file-move-literal" },
                detail: resolution.detail,
              }, "medium");
            } else {
              unresolved.push({
                category: resolution?.status === "ambiguous" ? "ambiguous-dynamic-cobol-call" : "dynamic-cobol-call",
                source: programName,
                detail: resolution?.detail ?? "CALL 标识符未能绑定到唯一目标；需要数据流或运行时证据。",
                path: file.path, line: lineNumber,
                resolution: resolution?.status === "ambiguous" ? "ambiguous" : "unresolved",
                confidence: resolution?.confidence ?? "low",
                ...(resolution ? {
                  resolver: { id: resolution.resolverId, version: resolution.resolverVersion,
                    strategy: "same-file-move-literal" },
                  ...(resolution.targets.length ? { candidateTargets: resolution.targets } : {}),
                } : {}),
              });
            }
          }
        }
        const perform = /\bPERFORM\s+([A-Z][A-Z0-9-]+)/i.exec(statement);
        if (perform?.[1] && !["UNTIL", "VARYING", "WITH", "TEST", "TIMES"].includes(perform[1].toUpperCase())) {
          const target = addNamedNode("symbol", programName + "::" + perform[1],
            { path: file.path, line: lineNumber }, { language: "COBOL", symbolKind: "paragraph" });
          addEdge(programId, target, "performs",
            { kind: "cobol", path: file.path, line: lineNumber, detail: "COBOL PERFORM paragraph" }, "high");
        }
        const copy = /\bCOPY\s+([A-Z0-9_.-]+)/i.exec(statement);
        if (copy?.[1]) {
          const target = addNamedNode("copybook", copy[1].replace(/\.$/, ""), { path: file.path, line: lineNumber });
          addEdge(programId, target, "copies",
            { kind: "cobol", path: file.path, line: lineNumber, detail: "COBOL COPY statement" }, "high");
        }
        const cicsStart = /\bSTART\s+TRANSID\s*\(\s*['"]([^'"]+)['"]\s*\)/i.exec(statement);
        if (cicsStart?.[1]) {
          const target = addNamedNode("transaction", cicsStart[1], { path: file.path, line: lineNumber });
          addEdge(programId, target, "triggers",
            { kind: "cobol", path: file.path, line: lineNumber, detail: "CICS START TRANSID" }, "high");
        }
        const cicsCall = /\b(?:LINK|XCTL)\s+PROGRAM\s*\(\s*['"]([^'"]+)['"]\s*\)/i.exec(statement);
        if (cicsCall?.[1]) {
          const target = addNamedNode("program", cicsCall[1], { path: file.path, line: lineNumber });
          addEdge(programId, target, "invokes",
            { kind: "cobol", path: file.path, line: lineNumber, detail: "CICS program transfer" }, "high");
        }
        const cicsQueue = /\b(WRITEQ|READQ)\s+(TS|TD)\s+QUEUE\s*\(\s*['"]([^'"]+)['"]\s*\)/i.exec(statement);
        if (cicsQueue?.[3]) {
          const target = addNamedNode("queue", cicsQueue[3], { path: file.path, line: lineNumber },
            { queueType: cicsQueue[2]!.toUpperCase() === "TS" ? "temporary-storage" : "transient-data" });
          addEdge(programId, target, cicsQueue[1]!.toUpperCase() === "WRITEQ" ? "publishes" : "subscribes",
            { kind: "cobol", path: file.path, line: lineNumber, detail: "CICS " + cicsQueue[2]!.toUpperCase() + " queue" }, "high");
        }
      }
      for (const selection of parseCobolSelects(content)) {
        const target = addNamedNode("file_resource", selection.target, { path: file.path, line: selection.line },
          { cobolFileSymbol: selection.name });
        addEdge(programId, target, "depends_on",
          { kind: "cobol", path: file.path, line: selection.line,
            detail: "SELECT " + selection.name + " ASSIGN TO " + selection.target }, "high");
      }
      if (inExecSql) unresolved.push({ category: "incomplete-cobol-sql", source: programName,
        detail: "EXEC SQL block has no END-EXEC in the captured source.", path: file.path, line: execSqlLine });
    }

    if (isJcl(file)) {
      const records = parseJclRecords(content);
      const jobRecord = records.find((record) => record.operation === "JOB" || record.operation === "PROC");
      const activeJob = jobRecord?.name ?? basename(file.path).replace(/\.[^.]+$/, "");
      const jobId = addNamedNode("job", activeJob, { path: file.path,
        ...(jobRecord ? { line: jobRecord.line } : {}) }, undefined, true);
      const symbols = new Map<string, string>();
      for (const record of records) {
        if (record.operation !== "SET" && record.operation !== "PROC") continue;
        for (const item of record.operand.matchAll(/\b([A-Z0-9#$@]+)\s*=\s*([^,\s]+)/gi)) {
          if (item[1] && item[2]) symbols.set(item[1].toUpperCase(), item[2]);
        }
      }
      for (const record of records) {
        const operand = expandJclSymbols(record.operand, symbols);
        if (record.operation === "EXEC") {
          const program = /\bPGM\s*=\s*([A-Z0-9#$@.-]+)/i.exec(operand)?.[1]?.replace(/\.$/, "");
          const explicitProc = /\bPROC\s*=\s*([A-Z0-9#$@.-]+)/i.exec(operand)?.[1]?.replace(/\.$/, "");
          const bareProc = !program && !explicitProc
            ? /^\s*([A-Z0-9#$@-]{1,8})(?:\s*,|\s|$)/i.exec(operand)?.[1]
            : undefined;
          const proc = explicitProc ?? (
            bareProc && !new Set(["REGION", "TIME", "PARM", "COND", "ACCT", "DYNAMNBR", "ADDRSPC", "MEMLIMIT"])
              .has(bareProc.toUpperCase()) ? bareProc : undefined
          );
          if (program) {
            const target = addNamedNode("program", program, { path: file.path, line: record.line },
              { jclStep: record.name });
            addEdge(jobId, target, "invokes",
              { kind: "jcl", path: file.path, line: record.line,
                resolution: "resolved",
                resolver: { id: "jcl-exec-program", version: "1.0.0", strategy: "exec-pgm-literal" },
                detail: "JCL EXEC " + record.name + " PGM=" + program }, "high");
          } else if (proc) {
            const definitions = jclProcDefinitions.get(proc.toUpperCase()) ?? [];
            const procOperand = explicitProc
              ? operand.replace(/\bPROC\s*=\s*[A-Z0-9#$@.-]+\.?/i, "")
              : operand.replace(/^\s*[A-Z0-9#$@-]{1,8}/, "");
            const procOverrides = [...procOperand.matchAll(/\b([A-Z0-9#$@]+)\s*=\s*([^,\s]+)/gi)]
              .filter((item) => item[1] && item[1].toUpperCase() !== "PROC")
              .map((item) => ({ name: item[1]!.toUpperCase(), value: item[2] ?? "" }))
              .sort((left, right) => left.name.localeCompare(right.name));
            if (definitions.length === 1) {
              const definition = definitions[0]!;
              const target = addNamedNode("job", proc, definition, { jclKind: "procedure" }, true);
              addEdge(jobId, target, "invokes", {
                kind: "jcl", path: file.path, line: record.line, resolution: "resolved",
                resolver: { id: "jcl-proc-resolution", version: "1.0.0", strategy: "unique-repository-proc-definition" },
                detail: "JCL EXEC " + record.name + " 调用仓库内 PROC " + proc +
                  "，定义位置 " + definition.path + ":" + definition.line,
              }, "high");
              if (procOverrides.length) unresolved.push({
                category: "jcl-proc-parameter-override",
                source: activeJob, path: file.path, line: record.line,
                resolution: "unresolved", confidence: "low",
                resolver: { id: "jcl-proc-resolution", version: "1.0.0", strategy: "proc-call-parameter-override-not-expanded" },
                detail: "JCL EXEC " + record.name + " 对 PROC " + proc + " 提供参数覆盖：" +
                  procOverrides.map((item) => item.name + "=" + item.value).join(", ") +
                  "；当前只解析 PROC 身份，尚未把调用点参数覆盖传播到 PROC 内部步骤。",
              });
            } else {
              unresolved.push({
                category: definitions.length > 1 ? "ambiguous-jcl-proc" : "jcl-proc-not-found",
                source: activeJob,
                path: file.path,
                line: record.line,
                resolution: definitions.length > 1 ? "ambiguous" : "unresolved",
                confidence: "low",
                resolver: { id: "jcl-proc-resolution", version: "1.0.0",
                  strategy: definitions.length > 1 ? "ambiguous-repository-proc-definition" : "repository-proc-definition-not-found" },
                ...(definitions.length > 1 ? {
                  candidateTargets: definitions.map((item) => item.path + ":" + item.line),
                } : {}),
                detail: definitions.length > 1
                  ? "JCL EXEC " + record.name + " 的 PROC " + proc + " 在仓库内有多个定义；未选择目标。"
                  : "JCL EXEC " + record.name + " 引用了未在扫描仓库内找到的 PROC " + proc + "；可能位于外部 PROCLIB。",
              });
            }
          }
          if (/&[A-Z0-9#$@]+/i.test(operand)) unresolved.push({
            category: "jcl-symbolic-parameter", source: activeJob,
            detail: "EXEC " + record.name + " contains an unresolved symbolic parameter: " + operand,
            path: file.path, line: record.line,
          });
        }
        if (record.operation === "DD") {
          const dsn = /\bDSN\s*=\s*[('""]?([A-Z0-9.$#@&-]+)/i.exec(operand)?.[1];
          if (dsn) {
            const target = addNamedNode("file_resource", dsn, { path: file.path, line: record.line },
              { jclDdName: record.name });
            const disp = /\bDISP\s*=\s*[\[(]?([A-Z]+)/i.exec(operand)?.[1]?.toUpperCase();
            const relation = disp === "NEW" || disp === "MOD" ? "writes_file" : "reads_file";
            addEdge(jobId, target, relation,
              { kind: "jcl", path: file.path, line: record.line,
                detail: "JCL DD DSN, DISP=" + (disp ?? "default") }, "high");
          }
          if (/&[A-Z0-9#$@]+/i.test(operand)) unresolved.push({
            category: "jcl-symbolic-parameter", source: activeJob,
            detail: "DD " + record.name + " contains an unresolved symbolic parameter: " + operand,
            path: file.path, line: record.line,
          });
        }
      }
    }

    if (extension === ".bms") {
      const mapset = /^\s*([A-Z0-9#$@-]+)\s+DFHMSD\b/im.exec(content);
      let mapsetId: string | undefined;
      if (mapset?.[1]) {
        mapsetId = addNamedNode("screen", mapset[1], { path: file.path,
          line: lineAt(content, mapset.index) }, { screenKind: "mapset" }, true);
      }
      let activeMap = mapsetId;
      let mapCount = 0;
      for (const [index, line] of content.split(/\r?\n/).entries()) {
        const map = /^\s*([A-Z0-9#$@-]+)\s+DFHMDI\b/i.exec(line);
        if (map?.[1]) {
          mapCount += 1;
          const mapId = addNamedNode("screen", map[1], { path: file.path, line: index + 1 },
            { screenKind: "map", mapset: mapset?.[1] ?? "" }, true);
          if (mapsetId) addEdge(mapsetId, mapId, "contains",
            { kind: "static-pattern", path: file.path, line: index + 1, detail: "BMS mapset contains map" }, "medium");
          activeMap = mapId;
        }
        const field = /^\s*([A-Z0-9#$@-]+)\s+DFHMDF\b/i.exec(line);
        if (field?.[1] && activeMap) {
          const fieldId = addNamedNode("symbol", field[1], { path: file.path, line: index + 1 },
            { language: "BMS", symbolKind: "map-field", map: mapset?.[1] ?? "" }, true);
          addEdge(activeMap, fieldId, "contains",
            { kind: "static-pattern", path: file.path, line: index + 1, detail: "BMS map field" }, "medium");
        }
      }
      if (!mapCount && mapsetId) unresolved.push({ category: "bms-map-definition",
        ...(mapset?.[1] ? { source: mapset[1] } : {}),
        detail: "BMS mapset has no named DFHMDI map in the captured source.", path: file.path });
    }

    if (extension === ".csd") {
      for (const definition of parseCsdDefinitions(content)) {
        const attributes = parseCsdAttributes(definition.body);
        const kind: SemanticNodeKind = definition.type === "MAPSET" ? "screen"
          : definition.type === "PROGRAM" ? "program"
            : definition.type === "TRANSACTION" ? "transaction"
              : definition.type === "FILE" ? "file_resource" : "service";
        const target = addNamedNode(kind, definition.name, { path: file.path, line: definition.line },
          { csdDefinition: definition.type }, true);
        const programName = attributes.PROGRAM?.replace(/[()'"]/g, "");
        if (definition.type === "TRANSACTION" && programName) {
          const program = addNamedNode("program", programName, { path: file.path, line: definition.line });
          addEdge(target, program, "invokes",
            { kind: "static-pattern", path: file.path, line: definition.line, detail: "CICS CSD transaction to program" }, "medium");
        }
        const mapsetName = attributes.MAPSET?.replace(/[()'"]/g, "");
        if (definition.type === "PROGRAM" && mapsetName) {
          const mapsetNode = addNamedNode("screen", mapsetName, { path: file.path, line: definition.line });
          addEdge(target, mapsetNode, "depends_on",
            { kind: "static-pattern", path: file.path, line: definition.line, detail: "CICS CSD program mapset reference" }, "medium");
        }
      }
    }

    if (extension === ".psb") {
      let activePcb: string | undefined;
      for (const [index, line] of content.split(/\r?\n/).entries()) {
        const pcb = /^\s*([A-Z0-9#$@-]+)\s+PCB\b(.*)$/i.exec(line);
        if (pcb?.[1]) {
          const attributes = parseMacroOperands(pcb[2] ?? "");
          activePcb = addNamedNode("pcb", pcb[1], { path: file.path, line: index + 1 },
            { psbFile: basename(file.path), pcbType: attributes.TYPE ?? "unknown" }, true);
          const dbdName = attributes.DBDNAME?.replace(/[()'"]/g, "");
          if (dbdName) {
            const database = addNamedNode("database", dbdName, { path: file.path, line: index + 1 },
              { databaseType: "IMS" });
            addEdge(activePcb, database, "depends_on",
              { kind: "static-pattern", path: file.path, line: index + 1, detail: "IMS PCB DBDNAME" }, "medium");
          }
        }
        const segment = /^\s*SENSEG\s+NAME\s*=\s*([A-Z0-9#$@-]+)\s*,?\s*(.*)$/i.exec(line);
        if (segment?.[1]) {
          const attributes = parseMacroOperands(segment[2] ?? "");
          const segmentId = addNamedNode("ims_segment", segment[1], { path: file.path, line: index + 1 },
            { psbFile: basename(file.path) }, true);
          if (activePcb) addEdge(activePcb, segmentId, "contains",
            { kind: "static-pattern", path: file.path, line: index + 1, detail: "IMS PSB SENSEG" }, "medium");
          const parentName = attributes.PARENT?.replace(/[()'"]/g, "");
          if (parentName && parentName !== "0") {
            const parent = addNamedNode("ims_segment", parentName, { path: file.path, line: index + 1 });
            addEdge(parent, segmentId, "contains",
              { kind: "static-pattern", path: file.path, line: index + 1, detail: "IMS segment parent hierarchy" }, "medium");
          }
        }
      }
    }

    if (extension === ".dbd") {
      let databaseId: string | undefined;
      let parentSegment: string | undefined;
      for (const [index, line] of content.split(/\r?\n/).entries()) {
        const dbd = /^\s*DBD\s+NAME\s*=\s*([A-Z0-9#$@-]+)/i.exec(line);
        if (dbd?.[1]) databaseId = addNamedNode("database", dbd[1], { path: file.path, line: index + 1 },
          { databaseType: "IMS" }, true);
        const segment = /^\s*SEGM\s+NAME\s*=\s*([A-Z0-9#$@-]+)\s*,?\s*(.*)$/i.exec(line);
        if (segment?.[1]) {
          const attributes = parseMacroOperands(segment[2] ?? "");
          parentSegment = addNamedNode("ims_segment", segment[1], { path: file.path, line: index + 1 },
            { dbdFile: basename(file.path) }, true);
          if (databaseId) addEdge(databaseId, parentSegment, "contains",
            { kind: "static-pattern", path: file.path, line: index + 1, detail: "IMS DBD segment" }, "medium");
          const parentName = attributes.PARENT?.replace(/[()'"]/g, "");
          if (parentName && parentName !== "0") {
            const parent = addNamedNode("ims_segment", parentName, { path: file.path, line: index + 1 });
            addEdge(parent, parentSegment, "contains",
              { kind: "static-pattern", path: file.path, line: index + 1, detail: "IMS DBD segment parent" }, "medium");
          }
        }
        const field = /^\s*FIELD\s+NAME=\(\s*([A-Z0-9#$@-]+)/i.exec(line);
        if (field?.[1] && parentSegment) {
          const fieldId = addNamedNode("symbol", parentSegment + "." + field[1],
            { path: file.path, line: index + 1 }, { symbolKind: "ims-field", language: "IMS" }, true);
          addEdge(parentSegment, fieldId, "contains",
            { kind: "static-pattern", path: file.path, line: index + 1, detail: "IMS DBD field" }, "medium");
        }
        const child = /^\s*LCHILD\s+NAME=\(\s*([A-Z0-9#$@-]+)\s*,\s*([A-Z0-9#$@-]+)/i.exec(line);
        if (child?.[2] && databaseId) {
          const targetDatabase = addNamedNode("database", child[2], { path: file.path, line: index + 1 },
            { databaseType: "IMS" });
          addEdge(databaseId, targetDatabase, "depends_on",
            { kind: "static-pattern", path: file.path, line: index + 1, detail: "IMS DBD logical child database" }, "medium");
        }
      }
    }

    if (fileName === ".gitmodules") {
      let modulePath = "";
      let url = "";
      const flush = (): void => {
        if (modulePath && url) {
          const target = addNamedNode("repository", url, { path: file.path },
            { submodulePath: modulePath, remoteUrl: url });
          addEdge(rootNode, target, "depends_on",
            { kind: "build-manifest", path: file.path, detail: "Git submodule " + modulePath }, "high");
        }
      };
      for (const lineText of content.split(/\r?\n/)) {
        const header = /^\s*\[submodule\s+"([^"]+)"\]/i.exec(lineText);
        if (header) { flush(); modulePath = ""; url = ""; continue; }
        const pathMatch = /^\s*path\s*=\s*(.+)$/i.exec(lineText);
        const urlMatch = /^\s*url\s*=\s*(.+)$/i.exec(lineText);
        if (pathMatch) modulePath = cleanName(pathMatch[1] ?? "");
        if (urlMatch) url = cleanName(urlMatch[1] ?? "");
      }
      flush();
    }

    if (["CMakeLists.txt", "cmakelists.txt"].includes(basename(file.path).toLowerCase())) {
      const fetchContent = /\bFetchContent_Declare\s*\(\s*([A-Za-z0-9_.+-]+)[\s\S]{0,1200}?\bGIT_REPOSITORY\s+([^\s)]+)/gi;
      let fetched: RegExpExecArray | null;
      while ((fetched = fetchContent.exec(content)) !== null) {
        const packageName = fetched[1] ?? "unknown";
        const url = (fetched[2] ?? "").replace(/^["']|["']$/g, "");
        const target = addNamedNode("repository", url, { path: file.path, line: lineAt(content, fetched.index) },
          { fetchContentName: packageName, remoteUrl: url });
        addEdge(rootNode, target, "depends_on",
          { kind: "build-manifest", path: file.path, line: lineAt(content, fetched.index),
            detail: "CMake FetchContent repository" }, "high");
      }
      const findPackage = /\bfind_package\s*\(\s*([A-Za-z0-9_.+-]+)/gi;
      let packageMatch: RegExpExecArray | null;
      while ((packageMatch = findPackage.exec(content)) !== null) {
        const name = packageMatch[1] ?? "unknown";
        const target = addNamedNode("package", name, { path: file.path, line: lineAt(content, packageMatch.index) });
        addEdge(rootNode, target, "depends_on",
          { kind: "build-manifest", path: file.path, line: lineAt(content, packageMatch.index),
            detail: "CMake find_package" }, "high");
      }
    }

    if (extension === ".json" && basename(file.path).toLowerCase() === "vcpkg.json") {
      try {
        const manifest = JSON.parse(content) as { dependencies?: unknown[] };
        if (Array.isArray(manifest.dependencies)) {
          for (const dependency of manifest.dependencies) {
            const name = typeof dependency === "string" ? dependency
              : dependency && typeof dependency === "object" && typeof (dependency as Record<string, unknown>).name === "string"
                ? String((dependency as Record<string, unknown>).name) : undefined;
            if (!name) continue;
            const target = addNamedNode("package", name, { path: file.path });
            addEdge(rootNode, target, "depends_on",
              { kind: "build-manifest", path: file.path, detail: "vcpkg manifest dependency" }, "high");
          }
        }
      } catch {
        unresolved.push({ category: "invalid-vcpkg-manifest", detail: "vcpkg.json is not valid JSON.", path: file.path });
      }
    }

    if (/\b(?:schedule|cron|on\s*:\s*schedule|ExecStart|add_task)\b/i.test(content) &&
      [".yaml", ".yml", ".sh", ".bash", ".xml", ".ini", ".cfg", ".conf", ".properties"].includes(extension)) {
      const lineMatch = /^.*\b(?:cron|schedule|ExecStart|add_task)\b.*$/im.exec(content);
      const jobName = file.path + (lineMatch?.[0] ? " :: " + lineMatch[0].trim().slice(0, 80) : "");
      const target = addNamedNode("job", jobName, { path: file.path,
        ...(lineMatch ? { line: lineAt(content, lineMatch.index) } : {}) });
      addEdge(fileId, target, "schedules",
        { kind: "static-pattern", path: file.path, ...(lineMatch ? { line: lineAt(content, lineMatch.index) } : {}),
          detail: "Schedule or job configuration candidate; verify the scheduler binding." }, "low");
    }
  }

  // 单文件函数指针与回调注册分析：仅生成静态候选，绝不标记为 runtime observed。
  const dynamicLanguages = new Set(["c", "cpp", "c++", "typescript", "javascript", "ts", "js"]);
  for (const astFile of ast.files) {
    if (astFile.status !== "parsed" || !dynamicLanguages.has(astFile.language.toLowerCase())) continue;
    const content = await readLocalFile(astFile.path);
    if (content === undefined) continue;
    const result = analyzeDynamicRelations(astFile.path, content, astFile);
    for (const candidate of result.relations) {
      const sourceId = candidate.caller
        ? addNamedNode("symbol", candidate.caller.qualifiedName, {
            path: astFile.path, line: candidate.line,
          })
        : addFile(astFile.path);
      const targetId = addNamedNode("symbol", candidate.target.qualifiedName, {
        path: astFile.path, line: candidate.target.startLine,
      }, { dynamicCandidate: true });
      addEdge(sourceId, targetId, candidate.relation, {
        kind: "static-pattern", path: astFile.path, line: candidate.line,
        resolution: candidate.resolution,
        resolver: { id: candidate.resolverId, version: candidate.resolverVersion, strategy: candidate.strategy },
        detail: candidate.detail + " 该关系仍需人工或更强语义证据确认。",
      }, candidate.confidence);
    }
    for (const issue of result.unresolved) {
      unresolved.push({
        category: issue.category, source: astFile.path, path: issue.path, line: issue.line,
        detail: issue.detail,
        resolution: issue.resolution,
        confidence: issue.confidence,
        resolver: { id: issue.resolverId, version: issue.resolverVersion, strategy: issue.strategy },
        ...(issue.candidateTargets?.length ? { candidateTargets: issue.candidateTargets } : {}),
      });
    }
  }

  // 导入规范化编译器 / LSP 导出文件。这些文件只作为数据读取，不会执行。
  const evidenceSpecs: Array<{
    name: string; kind: "compiler" | "lsp" | "cross-repository";
    scip?: boolean; clang?: boolean; path?: string; artifact?: string;
  }> = [
    { name: "compiler.json", kind: "compiler" }, { name: "lsp.json", kind: "lsp" },
    { name: "scip.json", kind: "compiler", scip: true },
    { name: "cpp-clang-semantic.json", kind: "compiler", clang: true,
      path: ".legacy-modernization/evidence/ast/cpp-clang-semantic.json",
      artifact: ".legacy-modernization/evidence/ast/cpp-clang-semantic.json" },
    { name: "repositories.json", kind: "cross-repository" },
  ];
  for (const spec of evidenceSpecs) {
    const evidencePath = spec.path ?? join(evidenceDirectory, spec.name);
    let text: string;
    try { text = (await readFileWithinRoot(root, evidencePath, 64 * 1024 * 1024)).toString("utf8"); }
    catch { externalEvidence[spec.name] = { loaded: false, edges: 0 }; continue; }
    try {
      if (Buffer.byteLength(text, "utf8") > 64 * 1024 * 1024) {
        throw new Error("Evidence file exceeds the 64 MiB import limit.");
      }
      const rawPayload = JSON.parse(text) as unknown;
      const inventoryPaths = new Set(snapshot.files.map((file) => file.path));
      const scipResult = spec.scip ? adaptScipJsonIndex(rawPayload, ast, inventoryPaths) : undefined;
      const scipRevisionStatus = scipResult
        ? !scipResult.revision ? "index-missing" as const
          : !repositoryRevision ? "repository-unavailable" as const
            : scipRevisionMatches(scipResult.revision, repositoryRevision) ? "matched" as const : "mismatch" as const
        : undefined;
      const clangResult = spec.clang ? adaptClangAnalysisReport(rawPayload, inventoryPaths) : undefined;
      const payload = (scipResult
        ? { schemaVersion: 1, producer: scipResult.producer, revision: scipResult.revision, edges: scipResult.edges }
        : clangResult
          ? { schemaVersion: 1, producer: clangResult.compiler, edges: clangResult.edges }
          : rawPayload) as ImportedEvidence;
      if (payload.schemaVersion !== 1 || !Array.isArray(payload.edges)) {
        throw new Error("Expected schemaVersion 1 and an edges array.");
      }
      if (payload.edges.length > 500_000) {
        throw new Error("Evidence file exceeds the 500,000-edge import limit.");
      }
      let accepted = 0;
      for (const raw of payload.edges) {
        if (spec.scip && scipRevisionStatus === "mismatch") continue;
        const edge = raw as ImportedEdge;
        const source = endpointObject(edge.source ?? edge.from);
        const target = endpointObject(edge.target ?? edge.to);
        const type = relationType(edge.type ?? edge.relation);
        if (!source || !target || !type) {
          unresolved.push({ category: "invalid-imported-edge",
            detail: spec.name + " contains an edge with missing endpoint or unsupported relationship." });
          continue;
        }
        const makeEndpoint = (item: Endpoint): string => {
          const repoId = item.repositoryId ?? (item.repositoryUrl ? stableId("repository", item.repositoryUrl) : repositoryId);
          const file = item.file ? normalizedRelativePath(item.file) : undefined;
          if (file && item.symbol) return addNode("symbol", item.usr ?? item.symbol, repoId, {
            path: file, ...(item.line ? { line: item.line } : {}),
          }, { qualifiedName: item.symbol, ...(item.usr ? { usr: item.usr } : {}) });
          if (file) return addNode("file", file, repoId, { path: file });
          const nodeKind = item.kind && NODE_KINDS.has(item.kind as SemanticNodeKind)
            ? item.kind as SemanticNodeKind : "external";
          return addNode(nodeKind, item.usr ?? item.name ?? item.symbol ?? "unnamed", repoId,
            item.line ? { path: "", line: item.line } : undefined,
            item.usr ? { usr: item.usr } : undefined);
        };
        const sourceId = makeEndpoint(source);
        const targetId = makeEndpoint(target);
        const location = edge.location;
        const evidencePath = normalizedRelativePath(location?.file ?? location?.path ?? source.file ?? "");
        addEdge(sourceId, targetId, type, {
          kind: spec.kind,
          ...(evidencePath ? { path: evidencePath } : {}),
          ...(typeof (location?.line ?? edge.line) === "number" ? { line: location?.line ?? edge.line } : {}),
          artifact: spec.artifact ?? (".legacy-modernization/semantic-evidence/" + spec.name),
          ...(payload.revision ? { revision: payload.revision } : {}),
          resolution: edge.resolution ?? (
            scipResult ? "resolved"
              : spec.kind === "cross-repository" || edge.confidence === "low" ? "inferred"
                : "resolved"
          ),
          resolver: edge.resolver ?? (scipResult
            ? { id: "scip-json-adapter", version: "1.0.0", strategy: "symbol-occurrence-binding" }
            : clangResult
              ? { id: "clang-ast-adapter", version: "1.0.0",
                  strategy: type === "calls" ? "virtual-override-candidate-binding" : type + "-declaration-binding" }
              : { id: "external-evidence-importer", version: "1.0.0", strategy: spec.kind + "-" + type }),
          ...(edge.candidateTargets ? { candidateTargets: edge.candidateTargets } : {}),
          detail: edge.detail ?? payload.producer ?? spec.kind,
        }, edge.confidence ?? "high");
        accepted += 1;
      }
      externalEvidence[spec.name] = {
        loaded: true, edges: accepted,
        ...(scipResult ? {
          documents: scipResult.documents, coveredFiles: scipResult.coveredFiles,
          coveredPaths: scipResult.coveredPaths,
          occurrences: scipResult.occurrences, boundReferences: scipResult.boundReferences,
          unresolvedReferences: scipResult.unresolvedReferences,
          revisionStatus: scipRevisionStatus!,
        } : {}),
        ...(clangResult ? {
          files: clangResult.files, coveredFiles: clangResult.coveredFiles,
          coveredPaths: clangResult.coveredPaths, declarations: clangResult.declarations,
          virtualCalls: clangResult.virtualCalls,
          virtualCallCandidateEdges: clangResult.virtualCallCandidateEdges,
          unresolvedVirtualCalls: clangResult.unresolvedVirtualCalls,
          unresolvedReferences: clangResult.issues.length,
        } : {}),
      };
      if (scipResult && scipRevisionStatus === "matched") {
        for (const path of scipResult.coveredPaths) scipAuthorityPaths.add(path);
      } else if (scipResult) {
        unresolved.push({
          category: scipRevisionStatus === "mismatch" ? "scip-stale-revision" : "scip-revision-unverified",
          confidence: "low",
          resolution: "unresolved",
          resolver: { id: "scip-revision-gate", version: "1.0.0", strategy: "git-commit-exact-match" },
          detail: scipRevisionStatus === "mismatch"
            ? "SCIP 索引 revision 与当前 Git HEAD 不一致；已拒绝导入该索引关系。"
            : "SCIP 索引或当前仓库缺少可验证的 Git revision；关系仅作为附加证据，不参与 covered-file authority。",
        });
      }
      for (const issue of [...(scipResult?.issues ?? []), ...(clangResult?.issues ?? [])]) {
        unresolved.push({
          category: issue.category,
          ...(issue.path ? { path: issue.path, source: issue.path } : {}),
          ...("line" in issue && issue.line ? { line: issue.line } : {}),
          resolution: issue.category.includes("ambiguous") ? "ambiguous" : "unresolved",
          confidence: "low",
          resolver: {
            id: scipResult ? "scip-json-adapter" : clangResult ? "clang-ast-adapter" : "external-evidence-importer",
            version: "1.0.0",
            strategy: issue.category,
          },
          ...("candidateTargets" in issue && Array.isArray(issue.candidateTargets)
            ? { candidateTargets: issue.candidateTargets as string[] } : {}),
          detail: issue.detail,
        });
      }
      if (spec.kind === "compiler" || spec.kind === "lsp") compilerLspEdges += accepted;
    } catch (error) {
      externalEvidence[spec.name] = { loaded: false, edges: 0,
        error: error instanceof Error ? error.message : String(error) };
      unresolved.push({ category: "invalid-evidence-file",
        detail: spec.name + ": " + (error instanceof Error ? error.message : String(error)) });
    }
  }

  // 对 revision 一致的 SCIP 覆盖文件，编译器索引是该文件调用 / 符号引用关系的权威来源。
  // 删除较弱的语法或模式候选，避免同一文件出现相互冲突的名称猜测关系。
  let scipSuppressedInferredEdges = 0;
  if (scipAuthorityPaths.size) {
    for (const [id, edge] of edges) {
      const sourcePath = edge.evidence.path;
      const weakerEvidence = edge.evidence.kind === "tree-sitter-syntax" || edge.evidence.kind === "static-pattern";
      const callLikeRelation = edge.type === "calls" || edge.type === "references" || edge.type === "invokes";
      if (!sourcePath || !scipAuthorityPaths.has(sourcePath) || !weakerEvidence || !callLikeRelation) continue;
      edges.delete(id);
      const count = (evidenceCounts[edge.evidence.kind] ?? 0) - 1;
      if (count > 0) evidenceCounts[edge.evidence.kind] = count;
      else delete evidenceCounts[edge.evidence.kind];
      scipSuppressedInferredEdges += 1;
    }
    const scipCoverage = externalEvidence["scip.json"];
    if (scipCoverage?.loaded) {
      scipCoverage.authoritativeFiles = scipAuthorityPaths.size;
      scipCoverage.suppressedInferredEdges = scipSuppressedInferredEdges;
    }
  }

  // 支持 OpenTelemetry JSON 导出（resourceSpans/scopeSpans）或精简 spans 数组。
  const runtimeEvidencePath = join(evidenceDirectory, "runtime.json");
  try {
    const text = (await readFileWithinRoot(root, runtimeEvidencePath, 64 * 1024 * 1024)).toString("utf8");
    if (Buffer.byteLength(text, "utf8") > 64 * 1024 * 1024) {
      throw new Error("Runtime evidence file exceeds the 64 MiB import limit.");
    }
    const payload = JSON.parse(text) as unknown;
    const spans = allRuntimeSpans(payload);
    const spanNodes = new Map<string, string>();
    const spanPaths = new Map<string, string>();
    for (const span of spans) {
      const attrs = {
        ...attributesToRecord((span.resource as Record<string, unknown> | undefined)?.attributes),
        ...attributesToRecord(span.attributes),
      };
      const spanId = span.spanId ?? "";
      if (!spanId) continue;
      runtimeSpans += 1;
      const path = normalizedRelativePath(attrs["code.filepath"] ?? attrs["code.file.path"] ?? "");
      const functionName = attrs["code.function.name"] ?? attrs["code.function"] ?? attrs["code.namespace"];
      const serviceName = attrs["service.name"] ?? attrs["serviceName"];
      let sourceId: string | undefined;
      if (path && functionName) {
        sourceId = addNamedNode("symbol", functionName, { path }, { runtimeObserved: true });
      } else if (serviceName) {
        sourceId = addNamedNode("service", serviceName, undefined, { runtimeObserved: true });
      }
      if (sourceId) spanNodes.set(spanId, sourceId);
      if (path) spanPaths.set(spanId, path);

      const dbTable = attrs["db.sql.table"] ?? attrs["db.collection.name"] ?? attrs["db.table"];
      if (sourceId && dbTable) {
        const operation = (attrs["db.operation.name"] ?? attrs["db.operation"] ?? span.name ?? "").toLowerCase();
        const relation: SemanticRelationType =
          /insert|update|delete|write|merge|upsert/.test(operation) ? "writes_data" : "reads_data";
        const target = addNamedNode("table", dbTable, undefined, { runtimeObserved: true });
        addEdge(sourceId, target, relation, {
          kind: "runtime", artifact: ".legacy-modernization/semantic-evidence/runtime.json",
          ...(path ? { path } : {}),
          detail: "Observed OpenTelemetry database operation",
        }, "high");
      }

      const destination = attrs["messaging.destination.name"] ?? attrs["messaging.destination"] ??
        attrs["messaging.kafka.destination"] ?? attrs["messaging.rabbitmq.destination.routing_key"];
      if (sourceId && destination) {
        const operation = (attrs["messaging.operation.type"] ?? attrs["messaging.operation"] ?? span.name ?? "").toLowerCase();
        const relation: SemanticRelationType = /publish|send|produce/.test(operation) ? "publishes" : "subscribes";
        const target = addNamedNode("queue", destination, undefined, { runtimeObserved: true });
        addEdge(sourceId, target, relation, {
          kind: "runtime", artifact: ".legacy-modernization/semantic-evidence/runtime.json",
          ...(path ? { path } : {}),
          detail: "Observed OpenTelemetry messaging operation",
        }, "high");
      }

      const filePath = attrs["file.path"] ?? attrs["file.name"];
      if (sourceId && filePath) {
        const target = addNamedNode("file_resource", filePath, undefined, { runtimeObserved: true });
        const operation = (attrs["file.operation"] ?? span.name ?? "").toLowerCase();
        addEdge(sourceId, target, /write|create|rename|delete/.test(operation) ? "writes_file" : "reads_file",
          { kind: "runtime", artifact: ".legacy-modernization/semantic-evidence/runtime.json",
            ...(path ? { path } : {}), detail: "Observed OpenTelemetry file operation" }, "high");
      }
    }
    for (const span of spans) {
      const target = span.spanId ? spanNodes.get(span.spanId) : undefined;
      const source = span.parentSpanId ? spanNodes.get(span.parentSpanId) : undefined;
      if (source && target) {
        addEdge(source, target, "calls", {
          kind: "runtime", artifact: ".legacy-modernization/semantic-evidence/runtime.json",
          ...(span.parentSpanId && spanPaths.get(span.parentSpanId) ? { path: spanPaths.get(span.parentSpanId)! } :
            span.spanId && spanPaths.get(span.spanId) ? { path: spanPaths.get(span.spanId)! } : {}),
          detail: "Observed parent-child span relationship",
        }, "high");
      }
    }
    externalEvidence["runtime.json"] = { loaded: true, edges:
      [...edges.values()].filter((edge) => edge.evidence.kind === "runtime").length };
  } catch (error) {
    externalEvidence["runtime.json"] = { loaded: false, edges: 0,
      ...(error && typeof error === "object" && "code" in error && (error as { code?: string }).code === "ENOENT"
        ? {} : { error: error instanceof Error ? error.message : String(error) }) };
  }

  const nodesList = [...nodes.values()].sort((left, right) => left.id.localeCompare(right.id));
  const edgesList = [...edges.values()].sort((left, right) => left.id.localeCompare(right.id));
  const nodesByKind: Record<string, number> = {};
  const edgesByType: Record<string, number> = {};
  const edgesByEvidence: Record<string, number> = {};
  for (const node of nodesList) addCounts(nodesByKind, node.kind);
  for (const edge of edgesList) {
    addCounts(edgesByType, edge.type);
    addCounts(edgesByEvidence, edge.evidence.kind);
  }
  return {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    generator: "semantic-evidence-layer",
    repository: { id: repositoryId, name: repositoryName, root, ...(repositoryRevision ? { revision: repositoryRevision } : {}) },
    nodes: nodesList,
    edges: edgesList,
    platforms: detectPlatformCandidates(snapshot.files),
    unresolved: unresolved.map((item) => ({
      ...item,
      confidence: item.confidence ?? "low",
      resolution: item.resolution ?? "unresolved",
      resolver: item.resolver ?? {
        id: "semantic-evidence-reconciliation",
        version: "1.0.0",
        strategy: "unresolved-evidence-review",
      },
    })).sort((left, right) =>
      (left.path ?? "").localeCompare(right.path ?? "") || (left.line ?? 0) - (right.line ?? 0)),
    cobolFindings: cobolFindings.sort((left, right) => left.source.path.localeCompare(right.source.path) ||
      left.source.line - right.source.line || left.id.localeCompare(right.id)),
    coverage: {
      inventoryFiles: snapshot.files.length,
      inspectedFiles,
      skippedOversizeFiles,
      inventoryTruncated: snapshot.truncated,
      externalEvidence,
      runtimeSpans,
      compilerLspEdges,
      evidenceCounts: Object.fromEntries(Object.entries(evidenceCounts).sort(([a], [b]) => a.localeCompare(b))),
    },
    stats: {
      nodes: nodesList.length,
      edges: edgesList.length,
      nodesByKind: Object.fromEntries(Object.entries(nodesByKind).sort(([a], [b]) => a.localeCompare(b))),
      edgesByType: Object.fromEntries(Object.entries(edgesByType).sort(([a], [b]) => a.localeCompare(b))),
      edgesByEvidence: Object.fromEntries(Object.entries(edgesByEvidence).sort(([a], [b]) => a.localeCompare(b))),
    },
  };
}
