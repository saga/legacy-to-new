import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { basename, isAbsolute, join, relative, resolve, sep } from "node:path";
import type { AstSnapshot } from "../discovery/ast.js";
import type { DiscoverySnapshot, ScannedFile } from "../discovery/scanner.js";

export type SemanticNodeKind =
  | "repository" | "file" | "symbol" | "service" | "package" | "table" | "database"
  | "file_resource" | "queue" | "job" | "program" | "copybook" | "external";

export type SemanticRelationType =
  | "contains" | "calls" | "references" | "inherits" | "implements" | "depends_on"
  | "reads_data" | "writes_data" | "reads_file" | "writes_file" | "publishes"
  | "subscribes" | "invokes" | "copies" | "performs" | "schedules" | "triggers";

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
  unresolved: Array<{ category: string; source?: string; detail: string; path?: string; line?: number }>;
  coverage: {
    inventoryFiles: number;
    inspectedFiles: number;
    skippedOversizeFiles: number;
    inventoryTruncated: boolean;
    externalEvidence: Record<string, { loaded: boolean; edges: number; error?: string }>;
    runtimeSpans: number;
    compilerLspEdges: number;
    evidenceCounts: Record<string, number>;
  };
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
  "service", "package", "table", "file_resource", "queue", "job", "program", "copybook", "external",
]);
const UPPERCASE_IDENTITY_KINDS = new Set<SemanticNodeKind>([
  "table", "file_resource", "queue", "job", "program", "copybook",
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
  const pattern = /\b(CREATE\s+TABLE|ALTER\s+TABLE|FROM|JOIN|INTO|UPDATE|REFERENCES)\s+([A-Za-z0-9_$."-]+(?:\.[A-Za-z0-9_$."-]+)*)/gi;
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
    if (keyword === "CREATE" || keyword === "ALTER") {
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
): Promise<SemanticGraph> {
  const root = resolve(rootPath);
  const repositoryName = basename(root);
  const repositoryId = stableId("repository", repositoryName);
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
    const key = [source, target, type, evidence.kind, evidence.path ?? "", evidence.line ?? 0,
      evidence.artifact ?? "", evidence.revision ?? ""].join(":");
    const id = stableId("semantic_edge", key);
    if (!edges.has(id)) {
      edges.set(id, { id, source, target, type, evidence, confidence });
      addCounts(evidenceCounts, evidence.kind);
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
      const data = await readFile(absolutePath);
      if (data.byteLength > 512 * 1024 || data.includes(0)) return undefined;
      return data.toString("utf8");
    } catch { return undefined; }
  };

  for (const file of snapshot.files) {
    const extension = file.extension.toLowerCase();
    const fileName = basename(file.path).toLowerCase();
    const semanticCandidate = [".c", ".h", ".cc", ".cpp", ".hpp", ".sql", ".ddl", ".yaml", ".yml", ".json",
      ".xml", ".sh", ".bash", ".cbl", ".cob", ".cpy", ".cobol", ".jcl", ".proc", ".prc", ".ini", ".cfg",
      ".conf", ".properties", ".toml"].includes(extension) || fileName === ".gitmodules" ||
      ["C++", "C", "SQL"].includes(file.language);
    if (!semanticCandidate) continue;

    if (file.sizeBytes > 512 * 1024) { skippedOversizeFiles += 1; continue; }
    const content = await readLocalFile(file.path);
    if (content === undefined) {
      unresolved.push({ category: "source-unavailable", source: file.path,
        detail: "File could not be safely read or exceeded the semantic evidence size cap.", path: file.path });
      continue;
    }
    inspectedFiles += 1;
    const fileId = addFile(file.path);

    // 仅对 SQL / DDL 文件做整文件 SQL 模式提取；COBOL 只在 EXEC SQL 块内提取，
    // 避免把 DISPLAY 文本、MOVE 语句和自然语言注释误判为表引用。
    if (extension === ".sql" || extension === ".ddl") {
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
      const lines = content.split(/\r?\n/);
      let inExecSql = false;
      let execSql = "";
      let execSqlLine = 0;
      for (let index = 0; index < lines.length; index += 1) {
        const statement = stripCobolLine(lines[index] ?? "");
        if (!statement) continue;
        const lineNumber = index + 1;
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
        const call = /\bCALL\s+(['"])([^'"]+)\1/i.exec(statement);
        if (call?.[2]) {
          const target = addNamedNode("program", call[2], { path: file.path, line: lineNumber });
          addEdge(programId, target, "invokes",
            { kind: "cobol", path: file.path, line: lineNumber, detail: "COBOL CALL literal" }, "high");
        } else if (/\bCALL\s+[A-Z0-9-]+/i.test(statement)) {
          unresolved.push({ category: "dynamic-cobol-call", source: programName,
            detail: "CALL target is data-driven and requires runtime or data-flow resolution.", path: file.path, line: lineNumber });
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
        const select = /\bSELECT\s+([A-Z0-9-]+)[\s\S]{0,100}?\bASSIGN\s+TO\s+['"]?([A-Z0-9_.:/-]+)/i.exec(statement);
        if (select?.[1] && select?.[2]) {
          const target = addNamedNode("file_resource", select[2], { path: file.path, line: lineNumber },
            { cobolFileSymbol: select[1] });
          addEdge(programId, target, "depends_on",
            { kind: "cobol", path: file.path, line: lineNumber, detail: "SELECT/ASSIGN TO file mapping" }, "high");
        }
        const cicsCall = /\b(?:LINK|XCTL)\s+PROGRAM\s*\(\s*['"]([^'"]+)['"]\s*\)/i.exec(statement);
        if (cicsCall?.[1]) {
          const target = addNamedNode("program", cicsCall[1], { path: file.path, line: lineNumber });
          addEdge(programId, target, "invokes",
            { kind: "cobol", path: file.path, line: lineNumber, detail: "CICS program transfer" }, "high");
        }
        const cicsQueue = /\b(WRITEQ|READQ)\s+TS\s+QUEUE\s*\(\s*['"]([^'"]+)['"]\s*\)/i.exec(statement);
        if (cicsQueue?.[2]) {
          const target = addNamedNode("queue", cicsQueue[2], { path: file.path, line: lineNumber });
          addEdge(programId, target, cicsQueue[1]!.toUpperCase() === "WRITEQ" ? "publishes" : "subscribes",
            { kind: "cobol", path: file.path, line: lineNumber, detail: "CICS temporary-storage queue" }, "high");
        }
      }
      if (inExecSql) unresolved.push({ category: "incomplete-cobol-sql", source: programName,
        detail: "EXEC SQL block has no END-EXEC in the captured source.", path: file.path, line: execSqlLine });
    }

    if (isJcl(file)) {
      const lines = content.split(/\r?\n/);
      let activeJob = basename(file.path).replace(/\.[^.]+$/, "");
      const jobMatch = /^\/\/([A-Z0-9#$@-]+)\s+(?:JOB|PROC)\b/im.exec(content);
      if (jobMatch?.[1]) activeJob = jobMatch[1];
      const jobId = addNamedNode("job", activeJob, { path: file.path,
        ...(jobMatch ? { line: lineAt(content, jobMatch.index) } : {}) }, undefined, true);
      for (let index = 0; index < lines.length; index += 1) {
        const lineText = lines[index] ?? "";
        const lineNumber = index + 1;
        const exec = /^\/\/([A-Z0-9#$@-]+)\s+EXEC\s+(?:PGM|PROC)=([A-Z0-9#$@.-]+)/i.exec(lineText);
        if (exec?.[2]) {
          const target = addNamedNode(/PROC=/i.test(lineText) ? "job" : "program", exec[2],
            { path: file.path, line: lineNumber }, { ...(exec[1] ? { jclStep: exec[1] } : {}) });
          addEdge(jobId, target, "invokes",
            { kind: "jcl", path: file.path, line: lineNumber, detail: "JCL EXEC " + exec[1] }, "high");
        }
        const dd = /^\/\/([A-Z0-9#$@-]+)\s+DD\b.*?\bDSN\s*=\s*([A-Z0-9.$#@-]+)/i.exec(lineText);
        if (dd?.[2]) {
          const target = addNamedNode("file_resource", dd[2], { path: file.path, line: lineNumber },
            { ...(dd[1] ? { jclDdName: dd[1] } : {}) });
          const disp = /\bDISP\s*=\s*[\[(]?([A-Z]+)/i.exec(lineText)?.[1]?.toUpperCase();
          const relation = disp === "NEW" || disp === "MOD" ? "writes_file" : "reads_file";
          addEdge(jobId, target, relation,
            { kind: "jcl", path: file.path, line: lineNumber, detail: "JCL DD DSN, DISP=" + (disp ?? "default") }, "high");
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

  // 导入规范化编译器 / LSP 导出文件。这些文件只作为数据读取，不会执行。
  const evidenceSpecs: Array<{ name: string; kind: "compiler" | "lsp" | "cross-repository" }> = [
    { name: "compiler.json", kind: "compiler" }, { name: "lsp.json", kind: "lsp" },
    { name: "repositories.json", kind: "cross-repository" },
  ];
  for (const spec of evidenceSpecs) {
    const path = join(root, evidenceDirectory, spec.name);
    let text: string;
    try { text = await readFile(path, "utf8"); }
    catch { externalEvidence[spec.name] = { loaded: false, edges: 0 }; continue; }
    try {
      if (Buffer.byteLength(text, "utf8") > 64 * 1024 * 1024) {
        throw new Error("Evidence file exceeds the 64 MiB import limit.");
      }
      const payload = JSON.parse(text) as ImportedEvidence;
      if (payload.schemaVersion !== 1 || !Array.isArray(payload.edges)) {
        throw new Error("Expected schemaVersion 1 and an edges array.");
      }
      if (payload.edges.length > 500_000) {
        throw new Error("Evidence file exceeds the 500,000-edge import limit.");
      }
      let accepted = 0;
      for (const raw of payload.edges) {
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
          artifact: ".legacy-modernization/semantic-evidence/" + spec.name,
          ...(payload.revision ? { revision: payload.revision } : {}),
          detail: edge.detail ?? payload.producer ?? spec.kind,
        }, edge.confidence ?? "high");
        accepted += 1;
      }
      externalEvidence[spec.name] = { loaded: true, edges: accepted };
      if (spec.kind === "compiler" || spec.kind === "lsp") compilerLspEdges += accepted;
    } catch (error) {
      externalEvidence[spec.name] = { loaded: false, edges: 0,
        error: error instanceof Error ? error.message : String(error) };
      unresolved.push({ category: "invalid-evidence-file",
        detail: spec.name + ": " + (error instanceof Error ? error.message : String(error)) });
    }
  }

  // 支持 OpenTelemetry JSON 导出（resourceSpans/scopeSpans）或精简 spans 数组。
  const runtimePath = join(root, evidenceDirectory, "runtime.json");
  try {
    const text = await readFile(runtimePath, "utf8");
    if (Buffer.byteLength(text, "utf8") > 64 * 1024 * 1024) {
      throw new Error("Runtime evidence file exceeds the 64 MiB import limit.");
    }
    const payload = JSON.parse(text) as unknown;
    const spans = allRuntimeSpans(payload);
    const spanNodes = new Map<string, string>();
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

      const dbTable = attrs["db.sql.table"] ?? attrs["db.collection.name"] ?? attrs["db.table"];
      if (sourceId && dbTable) {
        const operation = (attrs["db.operation.name"] ?? attrs["db.operation"] ?? span.name ?? "").toLowerCase();
        const relation: SemanticRelationType =
          /insert|update|delete|write|merge|upsert/.test(operation) ? "writes_data" : "reads_data";
        const target = addNamedNode("table", dbTable, undefined, { runtimeObserved: true });
        addEdge(sourceId, target, relation, {
          kind: "runtime", artifact: ".legacy-modernization/semantic-evidence/runtime.json",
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
          detail: "Observed OpenTelemetry messaging operation",
        }, "high");
      }

      const filePath = attrs["file.path"] ?? attrs["file.name"];
      if (sourceId && filePath) {
        const target = addNamedNode("file_resource", filePath, undefined, { runtimeObserved: true });
        const operation = (attrs["file.operation"] ?? span.name ?? "").toLowerCase();
        addEdge(sourceId, target, /write|create|rename|delete/.test(operation) ? "writes_file" : "reads_file",
          { kind: "runtime", artifact: ".legacy-modernization/semantic-evidence/runtime.json",
            detail: "Observed OpenTelemetry file operation" }, "high");
      }
    }
    for (const span of spans) {
      const target = span.spanId ? spanNodes.get(span.spanId) : undefined;
      const source = span.parentSpanId ? spanNodes.get(span.parentSpanId) : undefined;
      if (source && target) {
        addEdge(source, target, "calls", {
          kind: "runtime", artifact: ".legacy-modernization/semantic-evidence/runtime.json",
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
    repository: { id: repositoryId, name: repositoryName, root },
    nodes: nodesList,
    edges: edgesList,
    unresolved: unresolved.sort((left, right) =>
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
