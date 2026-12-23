export interface ClangEvidenceEndpoint {
  kind: "symbol" | "file";
  name: string;
  symbol?: string;
  file?: string;
  line?: number;
}

export interface ClangEvidenceEdge {
  source: ClangEvidenceEndpoint;
  target: ClangEvidenceEndpoint;
  type: "inherits" | "contains" | "calls";
  line?: number;
  confidence: "high" | "medium";
  detail: string;
  resolution?: "resolved" | "inferred" | "ambiguous" | "unresolved";
  candidateTargets?: string[];
  resolver?: { id: string; version: string; strategy: string };
  location?: { file: string; line?: number };
}

export interface ClangAdapterIssue {
  category:
    | "clang-invalid-file"
    | "clang-analysis-failed"
    | "clang-invalid-declaration"
    | "clang-virtual-call-unresolved"
    | "clang-virtual-call-ambiguous";
  path?: string;
  line?: number;
  candidateTargets?: string[];
  resolver?: { id: string; version: string; strategy: string };
  resolution?: "ambiguous" | "unresolved";
  confidence?: "low";
  detail: string;
}

export interface ClangAdapterResult {
  compiler: string;
  files: number;
  coveredFiles: number;
  coveredPaths: string[];
  declarations: number;
  virtualCalls: number;
  virtualCallCandidateEdges: number;
  unresolvedVirtualCalls: number;
  edges: ClangEvidenceEdge[];
  issues: ClangAdapterIssue[];
}

interface ClangVirtualCall {
  method: string;
  receiverType: string;
  signature?: string;
  caller?: string;
  line?: number;
}

interface ClangMember {
  name: string;
  kind: string;
  type?: string;
  access?: string;
  virtual: boolean;
  pure: boolean;
}

interface ClangClass {
  name: string;
  path: string;
  line?: number;
  bases: Array<{ type: string; access?: string; virtual: boolean }>;
  members: ClangMember[];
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

function normalizeCppType(value: string): string | undefined {
  let normalized = value.trim().replace(/\b(?:const|volatile|class|struct)\b/g, "").trim();
  normalized = normalized.replace(/\s*[*&]+\s*$/, "").trim();
  if (!normalized || /[<>()[\]]/.test(normalized)) return undefined;
  return normalized.replace(/\s+/g, " ");
}

function normalizeSignature(value: string | undefined): string | undefined {
  return value?.replace(/\s+/g, " ").trim();
}

function resolveClassByType(classes: ClangClass[], value: string): ClangClass | undefined {
  const normalized = normalizeCppType(value);
  if (!normalized) return undefined;
  const exact = classes.filter((item) => item.name === normalized);
  if (exact.length === 1) return exact[0];
  if (exact.length > 1) return undefined;
  const leaf = normalized.split("::").at(-1);
  if (!leaf) return undefined;
  const suffix = classes.filter((item) => item.name === leaf);
  return suffix.length === 1 ? suffix[0] : undefined;
}

function inheritsFrom(
  candidate: ClangClass,
  target: ClangClass,
  classes: ClangClass[],
  visited = new Set<string>(),
): boolean {
  const candidateKey = candidate.path + ":" + candidate.name;
  const targetKey = target.path + ":" + target.name;
  if (candidateKey === targetKey) return true;
  if (visited.has(candidateKey)) return false;
  visited.add(candidateKey);
  for (const base of candidate.bases) {
    const baseClass = resolveClassByType(classes, base.type);
    if (baseClass && inheritsFrom(baseClass, target, classes, visited)) return true;
  }
  return false;
}

/**
 * 将项目 Clang AST JSON 摘要转换为可查询的编译器证据。
 * 虚调用只展开同一报告内可证明的基类 / override 候选，不宣称运行时目标已确定。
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
  const classes: ClangClass[] = [];
  let coveredFiles = 0;
  let declarationCount = 0;
  let virtualCalls = 0;
  let virtualCallCandidateEdges = 0;
  let unresolvedVirtualCalls = 0;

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
      const bases = Array.isArray(declaration.bases) ? declaration.bases.flatMap((rawBase) => {
        const base = record(rawBase);
        if (!base || typeof base.type !== "string" || !base.type.trim()) return [];
        return [{
          type: base.type,
          ...(typeof base.access === "string" ? { access: base.access } : {}),
          virtual: base.virtual === true,
        }];
      }) : [];
      const members: ClangMember[] = Array.isArray(declaration.members)
        ? declaration.members.flatMap((rawMember) => {
          const member = record(rawMember);
          const memberName = member?.name;
          if (!member || typeof memberName !== "string" || !memberName.trim()) return [];
          return [{
            name: memberName,
            kind: typeof member.kind === "string" ? member.kind : "unknown",
            ...(typeof member.type === "string" ? { type: member.type } : {}),
            ...(typeof member.access === "string" ? { access: member.access } : {}),
            virtual: member.virtual === true,
            pure: member.pure === true,
          }];
        }) : [];
      if (/^(?:class|struct|union)$/i.test(String(declaration.kind ?? ""))) {
        classes.push({ name, path, ...(line ? { line } : {}), bases, members });
      }

      for (const base of bases) {
        edges.push({
          source,
          target: { kind: "symbol", name: base.type, symbol: base.type },
          type: "inherits", ...(line ? { line } : {}), confidence: "high", resolution: "resolved",
          resolver: { id: "clang-ast-adapter", version: "1.0.0", strategy: "base-class-binding" },
          detail: "Clang AST 确认的基类关系；access=" + String(base.access ?? "unknown") +
            "; virtual=" + String(base.virtual) + "。",
          location: { file: path, ...(line ? { line } : {}) },
        });
      }
      for (const member of members) {
        const qualifiedName = name + "::" + member.name;
        edges.push({
          source,
          target: {
            kind: "symbol", name: qualifiedName, symbol: qualifiedName,
            file: path, ...(line ? { line } : {}),
          },
          type: "contains", ...(line ? { line } : {}), confidence: "high", resolution: "resolved",
          resolver: { id: "clang-ast-adapter", version: "1.0.0", strategy: "member-declaration-binding" },
          detail: "Clang AST 成员声明；kind=" + member.kind +
            "; type=" + (member.type ?? "unknown") + "; access=" + (member.access ?? "unknown") +
            "; virtual=" + String(member.virtual) + "; pure=" + String(member.pure) + "。",
          location: { file: path, ...(line ? { line } : {}) },
        });
      }
    }
  }

  // 收集完整报告中的类层次，再解析每个已确认指向 virtual 方法的调用点。
  const classKeys = new Set<string>();
  const uniqueClasses = classes.filter((item) => {
    const key = item.path + ":" + item.name;
    if (classKeys.has(key)) return false;
    classKeys.add(key);
    return true;
  });
  for (const rawFile of root.files) {
    const file = record(rawFile);
    const path = file ? safePath(file.sourcePath) : undefined;
    if (!file || !path || file.status !== "passed" || !Array.isArray(file.virtualCalls)) continue;
    for (const rawCall of file.virtualCalls) {
      const call = record(rawCall) as (RecordValue & ClangVirtualCall) | undefined;
      if (!call || typeof call.method !== "string" || typeof call.receiverType !== "string") continue;
      virtualCalls += 1;
      const line = typeof call.line === "number" && Number.isInteger(call.line) && call.line > 0
        ? call.line : undefined;
      const baseClass = resolveClassByType(uniqueClasses, call.receiverType);
      if (!baseClass) {
        unresolvedVirtualCalls += 1;
        issues.push({
          category: "clang-virtual-call-unresolved", path, ...(line ? { line } : {}),
          detail: "虚调用接收者类型 " + call.receiverType + " 未能绑定到唯一的类声明。",
        });
        continue;
      }
      const baseMethods = baseClass.members.filter((member) =>
        member.name === call.method && member.virtual &&
        (!call.signature || normalizeSignature(member.type) === normalizeSignature(call.signature)));
      if (baseMethods.length !== 1) {
        unresolvedVirtualCalls += 1;
        issues.push({
          category: "clang-virtual-call-unresolved", path, ...(line ? { line } : {}),
          detail: "接收者类 " + baseClass.name + " 中的虚方法 " + call.method +
            " 未能绑定到唯一方法签名。",
        });
        continue;
      }
      const signature = normalizeSignature(call.signature ?? baseMethods[0]!.type);
      const candidates: Array<{ owner: ClangClass; member: ClangMember }> = [];
      for (const dynamicClass of uniqueClasses) {
        if (!inheritsFrom(dynamicClass, baseClass, uniqueClasses)) continue;
        const methods = dynamicClass.members.filter((member) =>
          member.name === call.method && member.virtual && !member.pure &&
          (!signature || normalizeSignature(member.type) === signature));
        for (const member of methods) candidates.push({ owner: dynamicClass, member });
      }
      const deduplicated = new Map<string, { owner: ClangClass; member: ClangMember }>();
      for (const candidate of candidates) {
        deduplicated.set(candidate.owner.path + ":" + candidate.owner.name + "::" + candidate.member.name,
          candidate);
      }
      if (deduplicated.size === 0) {
        unresolvedVirtualCalls += 1;
        issues.push({
          category: "clang-virtual-call-unresolved", path, ...(line ? { line } : {}),
          detail: "虚方法 " + baseClass.name + "::" + call.method +
            " 没有在当前 Clang 报告中找到可证明的非纯虚实现。",
        });
        continue;
      }
      const values = [...deduplicated.values()].sort((left, right) =>
        (left.owner.path + left.owner.name).localeCompare(right.owner.path + right.owner.name));
      if (values.length > 1) {
        issues.push({
          category: "clang-virtual-call-ambiguous", path, ...(line ? { line } : {}),
          candidateTargets: values.map((item) => item.owner.name + "::" + item.member.name).sort(),
          resolver: { id: "clang-ast-adapter", version: "1.0.0", strategy: "virtual-override-candidate-collection" },
          detail: "虚调用存在 " + values.length + " 个可能的静态 override 目标；全部保留为候选，不选择单一运行时目标。",
        });
      }
      const source: ClangEvidenceEndpoint = call.caller
        ? { kind: "symbol", name: call.caller, symbol: call.caller, file: path, ...(line ? { line } : {}) }
        : { kind: "file", name: path, file: path, ...(line ? { line } : {}) };
      for (const candidate of values) {
        const targetName = candidate.owner.name + "::" + candidate.member.name;
        edges.push({
          source,
          target: {
            kind: "symbol", name: targetName, symbol: targetName,
            file: candidate.owner.path, ...(candidate.owner.line ? { line: candidate.owner.line } : {}),
          },
          type: "calls", ...(line ? { line } : {}), confidence: "medium",
          resolution: values.length > 1 ? "ambiguous" : "inferred",
          candidateTargets: values.map((item) => item.owner.name + "::" + item.member.name).sort(),
          resolver: { id: "clang-ast-adapter", version: "1.0.0", strategy: "virtual-override-candidate-binding" },
          detail: "Clang AST 确认该调用点调用 virtual 方法；目标是报告内可见的 override 候选，不证明运行时对象类型或实际派发结果。",
          location: { file: path, ...(line ? { line } : {}) },
        });
        virtualCallCandidateEdges += 1;
      }
    }
  }

  if (edges.length > 500_000) throw new Error("Clang 关系数量超过 500,000 上限。");
  return {
    compiler, files: root.files.length, coveredFiles,
    coveredPaths: [...coveredPaths].sort(), declarations: declarationCount,
    virtualCalls, virtualCallCandidateEdges, unresolvedVirtualCalls,
    edges,
    issues: issues.map((issue) => ({
      ...issue,
      resolution: issue.resolution ?? (issue.category.includes("ambiguous") ? "ambiguous" : "unresolved"),
      confidence: "low" as const,
      resolver: issue.resolver ?? {
        id: "clang-ast-adapter",
        version: "1.0.0",
        strategy: issue.category,
      },
    })).sort((left, right) =>
      (left.path ?? "").localeCompare(right.path ?? "") ||
      (left.line ?? 0) - (right.line ?? 0) || left.category.localeCompare(right.category)),
  };
}
