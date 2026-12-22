export interface ClangEvidenceEndpoint {
  kind: "symbol";
  name: string;
  symbol: string;
  file?: string;
  line?: number;
}

export interface ClangEvidenceEdge {
  source: ClangEvidenceEndpoint;
  target: ClangEvidenceEndpoint;
  type: "inherits" | "contains";
  line?: number;
  confidence: "high";
  detail: string;
  location?: { file: string; line?: number };
}

export interface ClangAdapterIssue {
  category: "clang-invalid-file" | "clang-analysis-failed" | "clang-invalid-declaration";
  path?: string;
  detail: string;
}

export interface ClangAdapterResult {
  compiler: string;
  files: number;
  coveredFiles: number;
  coveredPaths: string[];
  declarations: number;
  edges: ClangEvidenceEdge[];
  issues: ClangAdapterIssue[];
}

type RecordValue = Record<string, unknown>;

function record(value: unknown): RecordValue | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? value as RecordValue : undefined;
}

function safePath(value: unknown): string | undefined {
  if (typeof value !== "string" || !value.trim()) return undefined;
  const normalized = value.replace(/\\/g, "/");
  if (normalized.startsWith("/") || /^[A-Za-z]:/.test(normalized)) return undefined;
  const parts = normalized.split("/");
  if (parts.some((part) => !part || part === "." || part === "..")) return undefined;
  return normalized;
}

/**
 * 将项目的 Clang AST JSON 摘要转换为可查询的编译器证据边。
 * 只导入 Clang 已确认的继承与声明成员结构，不推断虚函数运行时派发目标。
 */
export function adaptClangAnalysisReport(
  input: unknown,
  inventoryPaths: ReadonlySet<string>,
): ClangAdapterResult {
  const root = record(input);
  if (!root || root.schemaVersion !== 1 || !Array.isArray(root.files)) {
    throw new Error("Clang 语义报告必须包含 schemaVersion 1 和 files 数组。");
  }
  if (root.files.length > 100_000) throw new Error("Clang 报告翻译单元数超过 100,000 上限。");
  const compiler = typeof root.compiler === "string" && root.compiler.trim()
    ? root.compiler.trim() : "clang";
  const edges: ClangEvidenceEdge[] = [];
  const issues: ClangAdapterIssue[] = [];
  const coveredPaths = new Set<string>();
  let coveredFiles = 0;
  let declarationCount = 0;

  for (const rawFile of root.files) {
    const file = record(rawFile);
    const path = file ? safePath(file.sourcePath) : undefined;
    if (!file || !path || !inventoryPaths.has(path)) {
      issues.push({
        category: "clang-invalid-file",
        ...(path ? { path } : {}),
        detail: "Clang 报告路径无效或不属于当前仓库 inventory。",
      });
      continue;
    }
    if (file.status !== "passed") {
      issues.push({
        category: "clang-analysis-failed", path,
        detail: "Clang 未成功分析该翻译单元；该文件不生成编译器关系。",
      });
      continue;
    }
    coveredFiles += 1;
    coveredPaths.add(path);
    if (!Array.isArray(file.declarations)) continue;

    for (const rawDeclaration of file.declarations) {
      const declaration = record(rawDeclaration);
      const name = declaration?.name;
      if (!declaration || typeof name !== "string" || !name.trim()) {
        issues.push({
          category: "clang-invalid-declaration", path,
          detail: "Clang 报告中存在缺少名称的声明，已跳过该项。",
        });
        continue;
      }
      declarationCount += 1;
      const line = typeof declaration.line === "number" && Number.isInteger(declaration.line) && declaration.line > 0
        ? declaration.line : undefined;
      const source: ClangEvidenceEndpoint = {
        kind: "symbol", name, symbol: name, file: path, ...(line ? { line } : {}),
      };
      const bases = Array.isArray(declaration.bases) ? declaration.bases : [];
      for (const rawBase of bases) {
        const base = record(rawBase);
        if (!base || typeof base.type !== "string" || !base.type.trim()) continue;
        edges.push({
          source,
          target: { kind: "symbol", name: base.type, symbol: base.type },
          type: "inherits", ...(line ? { line } : {}), confidence: "high",
          detail: "Clang AST 确认的基类关系；access=" + String(base.access ?? "unknown") +
            "; virtual=" + String(base.virtual === true) + ".",
          ...(line ? { location: { file: path, line } } : { location: { file: path } }),
        });
      }
      const members = Array.isArray(declaration.members) ? declaration.members : [];
      for (const rawMember of members) {
        const member = record(rawMember);
        const memberName = member?.name;
        if (!member || typeof memberName !== "string" || !memberName.trim()) continue;
        const qualifiedName = name + "::" + memberName;
        const type = typeof member.type === "string" ? member.type : "unknown";
        edges.push({
          source,
          target: {
            kind: "symbol", name: qualifiedName, symbol: qualifiedName,
            file: path, ...(line ? { line } : {}),
          },
          type: "contains", ...(line ? { line } : {}), confidence: "high",
          detail: "Clang AST 成员声明；kind=" + String(member.kind ?? "unknown") +
            "; type=" + type + "; access=" + String(member.access ?? "unknown") +
            "; virtual=" + String(member.virtual === true) +
            "; pure=" + String(member.pure === true) + ".",
          ...(line ? { location: { file: path, line } } : { location: { file: path } }),
        });
      }
    }
    if (edges.length > 500_000) throw new Error("Clang 关系数量超过 500,000 上限。");
  }

  return {
    compiler, files: root.files.length, coveredFiles,
    coveredPaths: [...coveredPaths].sort(), declarations: declarationCount,
    edges,
    issues: issues.sort((left, right) =>
      (left.path ?? "").localeCompare(right.path ?? "") || left.category.localeCompare(right.category)),
  };
}
