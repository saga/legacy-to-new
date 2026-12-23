import type { AstSnapshot, AstFileResult, AstSymbol } from "../discovery/ast.js";

export interface ScipEvidenceEndpoint {
  kind: "file" | "symbol";
  name: string;
  file: string;
  symbol?: string;
  usr?: string;
  line?: number;
}

export interface ScipEvidenceEdge {
  source: ScipEvidenceEndpoint;
  target: ScipEvidenceEndpoint;
  type: "calls" | "references";
  line: number;
  confidence: "high";
  detail: string;
  resolution?: "resolved" | "ambiguous" | "unresolved";
  resolver?: { id: string; version: string; strategy: string };
  candidateTargets?: string[];
}

export interface ScipAdapterIssue {
  category: "scip-invalid-document" | "scip-unresolved-reference" | "scip-ambiguous-definition";
  path?: string;
  line?: number;
  resolution?: "ambiguous" | "unresolved";
  resolver?: { id: string; version: string; strategy: string };
  candidateTargets?: string[];
  confidence?: "low";
  detail: string;
}

export interface ScipAdapterResult {
  producer: string;
  revision?: string;
  documents: number;
  coveredFiles: number;
  coveredPaths: string[];
  occurrences: number;
  definitions: number;
  boundReferences: number;
  unresolvedReferences: number;
  edges: ScipEvidenceEdge[];
  issues: ScipAdapterIssue[];
}

type RecordValue = Record<string, unknown>;

function record(value: unknown): RecordValue | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? value as RecordValue : undefined;
}

function readField(value: RecordValue, camel: string, snake: string): unknown {
  return value[camel] ?? value[snake];
}

function normalizePath(value: unknown): string | undefined {
  if (typeof value !== "string" || !value.trim()) return undefined;
  const normalized = value.replace(/\\/g, "/");
  if (normalized.startsWith("/") || /^[A-Za-z]:/.test(normalized)) return undefined;
  const segments = normalized.split("/");
  if (segments.some((segment) => !segment || segment === "." || segment === "..")) return undefined;
  return normalized;
}

function occurrenceLine(value: RecordValue): number | undefined {
  const single = record(readField(value, "singleLineRange", "single_line_range"));
  if (single && typeof single.line === "number" && Number.isInteger(single.line) && single.line >= 0) {
    return single.line + 1;
  }
  const multi = record(readField(value, "multiLineRange", "multi_line_range"));
  if (multi) {
    const line = readField(multi, "startLine", "start_line");
    if (typeof line === "number" && Number.isInteger(line) && line >= 0) return line + 1;
  }
  const range = value.range;
  if (Array.isArray(range) && (range.length === 3 || range.length === 4) &&
      typeof range[0] === "number" && Number.isInteger(range[0]) && range[0] >= 0) {
    return range[0] + 1;
  }
  return undefined;
}

function occurrenceIsDefinition(value: RecordValue): boolean {
  const roles = readField(value, "symbolRoles", "symbol_roles");
  return typeof roles === "number" && Number.isInteger(roles) && (roles & 1) === 1;
}

function symbolLeaf(symbol: string): string {
  const tail = symbol.split(/[\\/#]/).at(-1) ?? symbol;
  return tail.split("(")[0]!.replace(/[.#:!?]+$/g, "").split("`").join("");
}

function findOwner(file: AstFileResult | undefined, line: number): AstSymbol | undefined {
  return file?.symbols
    .filter((symbol) => symbol.startLine <= line && symbol.endLine >= line)
    .sort((left, right) =>
      (left.endLine - left.startLine) - (right.endLine - right.startLine) ||
      left.qualifiedName.localeCompare(right.qualifiedName))[0];
}

/**
 * 将 scip print --json 输出映射到项目现有 SemanticGraph 导入边契约。
 * 输入是 JSON 导出，不是原始二进制 Protobuf .scip 文件；只接受仓库清单中的规范相对路径。
 */
export function adaptScipJsonIndex(
  input: unknown,
  ast: AstSnapshot,
  inventoryPaths: ReadonlySet<string>,
): ScipAdapterResult {
  const root = record(input);
  if (!root || !Array.isArray(root.documents)) throw new Error("SCIP JSON 必须包含 documents 数组。");
  if (root.documents.length > 500_000) throw new Error("SCIP JSON 文档数量超过 500,000 上限。");

  const metadata = record(root.metadata) ?? {};
  const toolInfo = record(readField(metadata, "toolInfo", "tool_info")) ?? {};
  const producer = typeof toolInfo.name === "string" && toolInfo.name.trim()
    ? toolInfo.name.trim() : "SCIP";
  const revisionValue = root.revision ?? metadata.revision;
  const revision = typeof revisionValue === "string" && revisionValue.trim() ? revisionValue.trim() : undefined;
  const astByPath = new Map(ast.files.map((file) => [file.path, file]));
  const definitions = new Map<string, Array<{ path: string; line: number }>>();
  const occurrences: Array<{ path: string; line: number; symbol: string; definition: boolean }> = [];
  const issues: ScipAdapterIssue[] = [];
  const coveredPaths = new Set<string>();
  let coveredFiles = 0;
  let occurrenceCount = 0;
  let definitionCount = 0;

  for (const rawDocument of root.documents) {
    const document = record(rawDocument);
    const path = document ? normalizePath(readField(document, "relativePath", "relative_path")) : undefined;
    if (!document || !path || !inventoryPaths.has(path)) {
      issues.push({
        category: "scip-invalid-document",
        ...(path ? { path } : {}),
        detail: "SCIP 文档路径无效，或不属于当前仓库 inventory；该文档不参与关系绑定。",
      });
      continue;
    }
    if (coveredPaths.has(path)) {
      issues.push({ category: "scip-invalid-document", path,
        detail: "SCIP 索引重复包含同一文件文档；重复文档不会重复计入覆盖率。" });
      continue;
    }
    coveredFiles += 1;
    coveredPaths.add(path);
    const values = Array.isArray(document.occurrences) ? document.occurrences : [];
    occurrenceCount += values.length;
    if (occurrenceCount > 2_000_000) throw new Error("SCIP occurrence 数量超过 2,000,000 上限。");
    for (const rawOccurrence of values) {
      const occurrence = record(rawOccurrence);
      const symbol = occurrence?.symbol;
      const line = occurrence ? occurrenceLine(occurrence) : undefined;
      if (!occurrence || typeof symbol !== "string" || !symbol.trim() || line === undefined) continue;
      const definition = occurrenceIsDefinition(occurrence);
      occurrences.push({ path, line, symbol, definition });
      if (definition) {
        const locations = definitions.get(symbol) ?? [];
        locations.push({ path, line });
        definitions.set(symbol, locations);
        definitionCount += 1;
      }
    }
  }

  const edges: ScipEvidenceEdge[] = [];
  let boundReferences = 0;
  let unresolvedReferences = 0;
  for (const occurrence of occurrences) {
    if (occurrence.definition) continue;
    const locations = definitions.get(occurrence.symbol) ?? [];
    if (locations.length !== 1) {
      unresolvedReferences += 1;
      issues.push({
        category: locations.length > 1 ? "scip-ambiguous-definition" : "scip-unresolved-reference",
        path: occurrence.path,
        line: occurrence.line,
        resolution: locations.length > 1 ? "ambiguous" : "unresolved",
        resolver: { id: "scip-json-adapter", version: "1.0.0", strategy: "unique-definition-binding" },
        ...(locations.length > 1 ? {
          candidateTargets: locations.map((location) => location.path + ":" + location.line).sort(),
        } : {}),
        detail: locations.length > 1
          ? "SCIP 符号存在多个定义位置，未自动选择目标：" + occurrence.symbol
          : "SCIP 符号没有仓库内定义位置（可能是外部依赖、缺失文档或未覆盖文件）：" + occurrence.symbol,
      });
      continue;
    }
    const targetLocation = locations[0]!;
    if (!inventoryPaths.has(targetLocation.path)) {
      unresolvedReferences += 1;
      issues.push({
        category: "scip-unresolved-reference", path: occurrence.path, line: occurrence.line,
        detail: "SCIP 目标定义不在当前仓库 inventory：" + occurrence.symbol,
      });
      continue;
    }

    const fileAst = astByPath.get(occurrence.path);
    const leaf = symbolLeaf(occurrence.symbol);
    const callMatches = (fileAst?.calls ?? []).filter((call) =>
      call.line === occurrence.line &&
      (call.callee === leaf || call.callee.endsWith("::" + leaf) || call.callee.endsWith("." + leaf)));
    const owner = callMatches.length === 1
      ? (callMatches[0]!.owner
        ? fileAst?.symbols.find((symbol) => symbol.qualifiedName === callMatches[0]!.owner ||
          symbol.name === callMatches[0]!.owner)
        : findOwner(fileAst, occurrence.line))
      : findOwner(fileAst, occurrence.line);
    const targetName = leaf || occurrence.symbol;
    edges.push({
      source: owner
        ? { kind: "symbol", name: owner.qualifiedName, symbol: owner.qualifiedName,
            file: occurrence.path, line: occurrence.line }
        : { kind: "file", name: occurrence.path, file: occurrence.path, line: occurrence.line },
      target: {
        kind: "symbol", name: occurrence.symbol, symbol: occurrence.symbol, usr: occurrence.symbol,
        file: targetLocation.path, line: targetLocation.line,
      },
      type: callMatches.length === 1 ? "calls" : "references",
      line: occurrence.line,
      confidence: "high",
      resolution: "resolved",
      resolver: { id: "scip-json-adapter", version: "1.0.0", strategy: "symbol-occurrence-binding" },
      detail: "SCIP compiler/indexer 精确符号绑定：" + targetName,
    });
    boundReferences += 1;
    if (edges.length > 500_000) throw new Error("SCIP 关系数量超过 500,000 上限。");
  }

  return {
    producer, ...(revision ? { revision } : {}),
    documents: root.documents.length,
    coveredFiles, coveredPaths: [...coveredPaths].sort(),
    occurrences: occurrenceCount, definitions: definitionCount,
    boundReferences, unresolvedReferences,
    edges,
    issues: issues.map((issue) => ({
      ...issue,
      resolution: issue.resolution ?? (issue.category.includes("ambiguous") ? "ambiguous" : "unresolved"),
      confidence: "low" as const,
      resolver: issue.resolver ?? {
        id: "scip-json-adapter",
        version: "1.0.0",
        strategy: issue.category,
      },
    })).sort((left, right) =>
      (left.path ?? "").localeCompare(right.path ?? "") || (left.line ?? 0) - (right.line ?? 0) ||
      left.category.localeCompare(right.category)),
  };
}
