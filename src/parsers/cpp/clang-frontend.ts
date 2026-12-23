import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { basename, relative, resolve, sep, isAbsolute } from "node:path";
import { z } from "zod";
import { redactSensitiveValues } from "../../discovery/scanner.js";
import {
  buildClangAstArguments,
  loadCompilationDatabase,
  selectCompilationCommand,
  type CompilationCommand,
} from "./compile-database.js";

export const CppClangDeclarationSchema = z.object({
  name: z.string(),
  kind: z.string(),
  line: z.number().int().nonnegative().optional(),
  bases: z.array(z.object({ type: z.string(), access: z.string().optional(), virtual: z.boolean() })),
  members: z.array(z.object({
    name: z.string(),
    kind: z.string(),
    type: z.string().optional(),
    access: z.string().optional(),
    virtual: z.boolean(),
    pure: z.boolean(),
    implicit: z.boolean(),
  })),
});
export type CppClangDeclaration = z.infer<typeof CppClangDeclarationSchema>;

export const CppClangVirtualCallSchema = z.object({
  method: z.string(),
  receiverType: z.string(),
  signature: z.string().optional(),
  caller: z.string().optional(),
  line: z.number().int().nonnegative().optional(),
});
export type CppClangVirtualCall = z.infer<typeof CppClangVirtualCallSchema>;

export const CppClangSemanticFileSchema = z.object({
  sourcePath: z.string(),
  compiler: z.string(),
  compilerHint: z.string(),
  commandIndex: z.number().int().nonnegative(),
  commandFingerprint: z.string().regex(/^[a-f0-9]{64}$/),
  workingDirectory: z.string(),
  exitCode: z.number().int(),
  status: z.enum(["passed", "failed"]),
  diagnostics: z.string(),
  declarations: z.array(CppClangDeclarationSchema),
  virtualCalls: z.array(CppClangVirtualCallSchema).default([]),
  features: z.record(z.string(), z.number().int().nonnegative()),
  unsupportedFeatures: z.array(z.string()),
});
export type CppClangSemanticFile = z.infer<typeof CppClangSemanticFileSchema>;

export const CppClangAnalysisReportSchema = z.object({
  schemaVersion: z.literal(1),
  generatedAt: z.string().datetime(),
  generator: z.literal("clang-ast-json"),
  status: z.enum(["passed", "failed"]),
  compilationDatabase: z.string(),
  compiler: z.string(),
  files: z.array(CppClangSemanticFileSchema),
  limitations: z.array(z.string()),
});
export type CppClangAnalysisReport = z.infer<typeof CppClangAnalysisReportSchema>;

export interface ClangExecutionResult {
  exitCode: number;
  stdout: string;
  stderr: string;
  errorMessage?: string;
}
export type ClangCommandRunner = (
  executable: string,
  args: string[],
  cwd: string,
  timeoutMs: number,
  maxBufferBytes: number,
) => Promise<ClangExecutionResult>;

export interface ClangFrontendOptions {
  compilationDatabasePath?: string;
  clangExecutable?: string;
  commandIndex?: number;
  timeoutMs?: number;
  maxBufferBytes?: number;
  runCommand?: ClangCommandRunner;
}

function defaultRunCommand(
  executable: string,
  args: string[],
  cwd: string,
  timeoutMs: number,
  maxBufferBytes: number,
): Promise<ClangExecutionResult> {
  return new Promise((resolveResult) => {
    execFile(executable, args, {
      cwd,
      timeout: timeoutMs,
      maxBuffer: maxBufferBytes,
      encoding: "utf8",
      windowsHide: true,
      shell: false,
    }, (error, stdout, stderr) => {
      const errorCode = error && typeof error.code === "number" ? error.code : undefined;
      resolveResult({
        exitCode: error ? (errorCode ?? 1) : 0,
        stdout: String(stdout ?? ""),
        stderr: String(stderr ?? ""),
        ...(error ? { errorMessage: error.message } : {}),
      });
    });
  });
}

function isPathInside(root: string, path: string): boolean {
  const rel = relative(root, path);
  return rel === "" || (!isAbsolute(rel) && rel !== ".." && !rel.startsWith(".." + sep));
}

function visitAst(root: unknown): Record<string, unknown>[] {
  if (!root || typeof root !== "object") throw new Error("Clang 没有返回 AST JSON 对象");
  const nodes: Record<string, unknown>[] = [];
  const pending: unknown[] = [root];
  while (pending.length) {
    const value = pending.pop();
    if (!value || typeof value !== "object") continue;
    const node = value as Record<string, unknown>;
    if (typeof node.kind === "string") nodes.push(node);
    if (Array.isArray(node.inner)) pending.push(...node.inner);
  }
  return nodes;
}

function lineOf(node: Record<string, unknown>): number | undefined {
  const loc = node.loc && typeof node.loc === "object" ? node.loc as Record<string, unknown> : undefined;
  if (typeof loc?.line === "number") return loc.line;
  const range = node.range && typeof node.range === "object" ? node.range as Record<string, unknown> : undefined;
  const begin = range?.begin && typeof range.begin === "object"
    ? range.begin as Record<string, unknown> : undefined;
  return typeof begin?.line === "number" ? begin.line : undefined;
}

function typeOf(node: Record<string, unknown>): string | undefined {
  const type = node.type && typeof node.type === "object" ? node.type as Record<string, unknown> : undefined;
  return typeof type?.qualType === "string" ? type.qualType : undefined;
}

function directChildren(node: Record<string, unknown>): Record<string, unknown>[] {
  return Array.isArray(node.inner)
    ? node.inner.filter((value): value is Record<string, unknown> =>
      Boolean(value && typeof value === "object" && typeof (value as Record<string, unknown>).kind === "string"))
    : [];
}

function summarizeDeclarations(nodes: Record<string, unknown>[]): CppClangDeclaration[] {
  const result: CppClangDeclaration[] = [];
  for (const node of nodes) {
    if (!["CXXRecordDecl", "RecordDecl"].includes(String(node.kind)) ||
        node.completeDefinition !== true || typeof node.name !== "string" || !node.name) continue;
    const bases = Array.isArray(node.bases) ? node.bases.flatMap((base) => {
      if (!base || typeof base !== "object") return [];
      const item = base as Record<string, unknown>;
      const type = item.type && typeof item.type === "object"
        ? (item.type as Record<string, unknown>).qualType : undefined;
      return typeof type === "string" ? [{
        type,
        ...(typeof item.access === "string" ? { access: item.access } : {}),
        virtual: item.isVirtual === true,
      }] : [];
    }) : [];
    const members = directChildren(node).filter((item) =>
      ["FieldDecl", "CXXMethodDecl", "CXXConstructorDecl", "CXXDestructorDecl",
        "CXXConversionDecl", "VarDecl"].includes(String(item.kind))).map((item) => ({
      name: typeof item.name === "string" ? item.name : "<anonymous>",
      kind: String(item.kind),
      ...(typeOf(item) ? { type: typeOf(item) } : {}),
      ...(typeof item.access === "string" ? { access: item.access } : {}),
      virtual: item.virtual === true || item.virtualAsWritten === true,
      pure: item.pure === true,
      implicit: item.isImplicit === true,
    }));
    result.push(CppClangDeclarationSchema.parse({
      name: node.name,
      kind: typeof node.tagUsed === "string" ? node.tagUsed : "class",
      ...(lineOf(node) !== undefined ? { line: lineOf(node) } : {}),
      bases,
      members,
    }));
  }
  return result;
}

function findDescendantKind(root: Record<string, unknown>, kind: string): Record<string, unknown> | undefined {
  const pending: unknown[] = [root];
  while (pending.length) {
    const value = pending.pop();
    if (!value || typeof value !== "object") continue;
    const node = value as Record<string, unknown>;
    if (node.kind === kind) return node;
    if (Array.isArray(node.inner)) pending.push(...node.inner);
  }
  return undefined;
}

function summarizeVirtualCalls(root: unknown): CppClangVirtualCall[] {
  const nodes = visitAst(root);
  const virtualMethods = new Map<string, { name: string; signature?: string }>();
  for (const node of nodes) {
    if (node.kind !== "CXXMethodDecl" ||
        (node.virtual !== true && node.virtualAsWritten !== true) ||
        typeof node.id !== "string" || typeof node.name !== "string") continue;
    const signature = typeOf(node);
    virtualMethods.set(node.id, { name: node.name, ...(signature ? { signature } : {}) });
  }

  const calls: CppClangVirtualCall[] = [];
  const pending: Array<{ value: unknown; className?: string; caller?: string }> = [{ value: root }];
  const seen = new Set<string>();
  while (pending.length) {
    const current = pending.pop()!;
    if (!current.value || typeof current.value !== "object") continue;
    const node = current.value as Record<string, unknown>;
    let className = current.className;
    let caller = current.caller;
    if (["CXXRecordDecl", "RecordDecl", "ClassTemplateSpecializationDecl"].includes(String(node.kind)) &&
        typeof node.name === "string" && node.name.trim()) {
      className = className ? className + "::" + node.name : node.name;
    }
    if (["FunctionDecl", "CXXMethodDecl", "CXXConstructorDecl", "CXXDestructorDecl",
      "CXXConversionDecl", "CXXDeductionGuideDecl"].includes(String(node.kind)) &&
        typeof node.name === "string" && node.name.trim()) {
      caller = className ? className + "::" + node.name : node.name;
    }

    if (node.kind === "CXXMemberCallExpr") {
      // 只检查被调用对象表达式，不扫描参数中的嵌套调用，避免错配 MemberExpr。
      const calleeExpression = directChildren(node)[0];
      const member = calleeExpression ? findDescendantKind(calleeExpression, "MemberExpr") : undefined;
      const declarationId = member?.referencedMemberDecl;
      const virtualMethod = typeof declarationId === "string" ? virtualMethods.get(declarationId) : undefined;
      const receiver = member ? directChildren(member)[0] : undefined;
      const receiverType = receiver ? typeOf(receiver) : undefined;
      const line = lineOf(node) ?? (member ? lineOf(member) : undefined);
      if (member && virtualMethod && typeof member.name === "string" &&
          receiverType && receiverType.trim() && line !== undefined) {
        const signature = virtualMethod.signature;
        const candidate: CppClangVirtualCall = {
          method: virtualMethod.name,
          receiverType: receiverType.trim(),
          ...(signature ? { signature } : {}),
          ...(caller ? { caller } : {}),
          line,
        };
        const key = [candidate.method, candidate.receiverType, candidate.signature ?? "",
          candidate.caller ?? "", candidate.line].join(":");
        if (!seen.has(key)) {
          seen.add(key);
          calls.push(candidate);
        }
      }
    }

    if (Array.isArray(node.inner)) {
      for (let index = node.inner.length - 1; index >= 0; index -= 1) {
        pending.push({ value: node.inner[index], ...(className ? { className } : {}), ...(caller ? { caller } : {}) });
      }
    }
  }

  return calls.sort((left, right) =>
    (left.line ?? 0) - (right.line ?? 0) ||
    left.method.localeCompare(right.method) ||
    left.receiverType.localeCompare(right.receiverType));
}

function analyzeFeatures(nodes: Record<string, unknown>[]): {
  features: Record<string, number>;
  unsupportedFeatures: string[];
} {
  const features: Record<string, number> = {
    constructors: 0, destructors: 0, virtualMethods: 0, virtualBases: 0,
    pointerTypes: 0, lvalueReferences: 0, rvalueReferences: 0,
    newExpressions: 0, deleteExpressions: 0, temporaryObjects: 0,
    templateDeclarations: 0, templateSpecializations: 0,
    rangeBasedFor: 0, lambdas: 0, macroExpansionLocations: 0,
  };
  const increment = (key: string): void => {
    features[key] = (features[key] ?? 0) + 1;
  };
  for (const node of nodes) {
    const kind = String(node.kind);
    if (kind === "CXXConstructorDecl" && node.isImplicit !== true) increment("constructors");
    if (kind === "CXXDestructorDecl" && node.isImplicit !== true) increment("destructors");
    if (kind === "CXXMethodDecl" && (node.virtual === true || node.virtualAsWritten === true)) increment("virtualMethods");
    if (Array.isArray(node.bases)) {
      for (const base of node.bases) {
        if (base && typeof base === "object" && (base as Record<string, unknown>).isVirtual === true) {
          increment("virtualBases");
        }
      }
    }
    if (["FieldDecl", "ParmVarDecl", "VarDecl"].includes(kind)) {
      const type = typeOf(node) ?? "";
      if (type.includes("*")) increment("pointerTypes");
      if (/(?<!&)&(?!&)/.test(type)) increment("lvalueReferences");
      if (type.includes("&&")) increment("rvalueReferences");
    }
    if (kind === "CXXNewExpr") increment("newExpressions");
    if (kind === "CXXDeleteExpr") increment("deleteExpressions");
    if (["CXXBindTemporaryExpr", "CXXTemporaryObjectExpr", "MaterializeTemporaryExpr"].includes(kind)) {
      increment("temporaryObjects");
    }
    if (["ClassTemplateDecl", "FunctionTemplateDecl"].includes(kind)) increment("templateDeclarations");
    if (kind.includes("TemplateSpecializationDecl")) increment("templateSpecializations");
    if (kind === "CXXForRangeStmt") increment("rangeBasedFor");
    if (kind === "LambdaExpr") increment("lambdas");
    const loc = node.loc && typeof node.loc === "object" ? node.loc as Record<string, unknown> : {};
    const range = node.range && typeof node.range === "object" ? node.range as Record<string, unknown> : {};
    const begin = range.begin && typeof range.begin === "object" ? range.begin as Record<string, unknown> : {};
    if (loc.expansionLoc || begin.expansionLoc) increment("macroExpansionLocations");
  }
  const unsupportedFeatures: string[] = [];
  const add = (key: string, label: string): void => {
    if ((features[key] ?? 0) > 0) unsupportedFeatures.push(label + "（" + features[key] + "）");
  };
  add("constructors", "构造器语义");
  add("destructors", "析构器语义");
  add("virtualMethods", "虚函数");
  add("virtualBases", "虚继承");
  add("pointerTypes", "指针类型");
  add("lvalueReferences", "左值引用");
  add("rvalueReferences", "右值引用");
  add("newExpressions", "动态分配");
  add("deleteExpressions", "动态释放");
  add("templateDeclarations", "模板声明");
  add("templateSpecializations", "模板特化");
  add("rangeBasedFor", "range-based for");
  add("lambdas", "Lambda");
  return { features, unsupportedFeatures };
}

function fingerprint(command: CompilationCommand): string {
  return createHash("sha256").update(JSON.stringify(command.arguments)).digest("hex");
}

function analyzeAstOutput(stdout: string): { declarations: CppClangDeclaration[]; virtualCalls: CppClangVirtualCall[]; features: Record<string, number>; unsupportedFeatures: string[] } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stdout.replace(/^\uFEFF/, "")) as unknown;
  } catch (error) {
    throw new Error("Clang AST 输出不是有效 JSON：" + (error instanceof Error ? error.message : String(error)));
  }
  const nodes = visitAst(parsed);
  const analysis = analyzeFeatures(nodes);
  return {
    declarations: summarizeDeclarations(nodes),
    virtualCalls: summarizeVirtualCalls(parsed),
    features: analysis.features,
    unsupportedFeatures: analysis.unsupportedFeatures,
  };
}

/** 使用编译数据库和 clang++ 运行真实的 C++ 语义解析；不会执行 Shell 或构建目标程序。 */
export async function analyzeCppWithClang(
  projectRoot: string,
  sourcePaths: string[],
  options: ClangFrontendOptions = {},
): Promise<CppClangAnalysisReport> {
  if (!sourcePaths.length) throw new Error("Clang 语义分析至少需要一个 C++ 翻译单元");
  const root = resolve(projectRoot);
  const database = await loadCompilationDatabase(root, options.compilationDatabasePath ?? "compile_commands.json");
  const compiler = options.clangExecutable ?? (process.env.CLANGXX?.trim() || "clang++");
  const timeoutMs = options.timeoutMs ?? 120_000;
  const maxBufferBytes = options.maxBufferBytes ?? 128 * 1024 * 1024;
  const runner = options.runCommand ?? defaultRunCommand;
  const files: CppClangSemanticFile[] = [];

  for (const sourcePath of sourcePaths) {
    const absoluteSource = resolve(root, sourcePath);
    if (!isPathInside(root, absoluteSource)) throw new Error("C++ 翻译单元必须位于仓库根目录内：" + sourcePath);
    const relativeSource = relative(root, absoluteSource).split(sep).join("/");
    const command = selectCompilationCommand(database.commands, root, relativeSource, options.commandIndex);
    const args = buildClangAstArguments(command);
    let result: ClangExecutionResult;
    try {
      result = await runner(compiler, args, command.directory, timeoutMs, maxBufferBytes);
    } catch (error) {
      result = {
        exitCode: 1, stdout: "", stderr: "",
        errorMessage: error instanceof Error ? error.message : String(error),
      };
    }
    const diagnostics = redactSensitiveValues(
      [result.stderr, result.errorMessage].filter(Boolean).join("\n").slice(0, 20_000),
    );
    let declarations: CppClangDeclaration[] = [];
    let virtualCalls: CppClangVirtualCall[] = [];
    let features: Record<string, number> = {};
    let unsupportedFeatures: string[] = [];
    let status: "passed" | "failed" = result.exitCode === 0 ? "passed" : "failed";
    if (result.stdout.trim()) {
      try {
        const analysis = analyzeAstOutput(result.stdout);
        declarations = analysis.declarations;
        virtualCalls = analysis.virtualCalls;
        features = analysis.features;
        unsupportedFeatures = analysis.unsupportedFeatures;
      } catch (error) {
        status = "failed";
        const detail = error instanceof Error ? error.message : String(error);
        files.push(CppClangSemanticFileSchema.parse({
          sourcePath: relativeSource,
          compiler: basename(compiler),
          compilerHint: command.compilerHint,
          commandIndex: command.index,
          commandFingerprint: fingerprint(command),
          workingDirectory: relative(root, command.directory).split(sep).join("/") || ".",
          exitCode: result.exitCode || 1,
          status,
          diagnostics: [diagnostics, detail].filter(Boolean).join("\n").slice(0, 20_000),
          declarations, virtualCalls, features, unsupportedFeatures,
        }));
        continue;
      }
    } else {
      status = "failed";
    }
    files.push(CppClangSemanticFileSchema.parse({
      sourcePath: relativeSource,
      compiler: basename(compiler),
      compilerHint: command.compilerHint,
      commandIndex: command.index,
      commandFingerprint: fingerprint(command),
      workingDirectory: relative(root, command.directory).split(sep).join("/") || ".",
      exitCode: result.exitCode,
      status,
      diagnostics: diagnostics || (status === "failed" ? "Clang 未返回 AST JSON。" : ""),
      declarations, virtualCalls, features, unsupportedFeatures,
    }));
  }

  const status = files.every((file) => file.status === "passed") ? "passed" : "failed";
  return CppClangAnalysisReportSchema.parse({
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    generator: "clang-ast-json",
    status,
    compilationDatabase: relative(root, database.path).split(sep).join("/") || basename(database.path),
    compiler: basename(compiler),
    files,
    limitations: [
      "本报告来自 Clang AST JSON 和编译命令，不执行目标程序，也不证明业务行为等价。",
      "AST JSON 的宏展开位置仅作为线索；完整宏定义、条件编译分支和预处理来源映射仍需专门的预处理记录器。",
      "虚调用点仅生成可能的 override 候选集合；静态接收者类型和 Clang AST 不足以证明运行时对象类型及实际派发目标。",
      "模板、指针、引用和对象生命周期当前只形成语义证据与阻断线索，不能视为目标语言已支持。",
      "同一翻译单元存在多个编译变体时，必须显式选择 command-index；不同宏定义可能改变程序语义。",
      "本工具拒绝插件参数和响应文件；如工程依赖这些编译选项，须人工审阅后再建立受控兼容策略。",
      "特征计数来自完整翻译单元 AST，可能包含头文件与模板实例化内容；不能直接解释为主源文件自身的定义数量。",
    ],
  });
}
