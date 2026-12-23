import type { AstFileResult, AstSymbol } from "./ast.js";

export interface DynamicRelationCandidate {
  resolverId: string;
  resolverVersion: string;
  resolution: "inferred";
  path: string;
  line: number;
  caller?: AstSymbol;
  target: AstSymbol;
  relation: "calls" | "invokes";
  strategy: "function-pointer" | "callback-registration";
  confidence: "medium" | "low";
  detail: string;
}

export interface DynamicResolutionIssue {
  resolverId: string;
  resolverVersion: string;
  strategy: "function-pointer" | "callback-registration";
  resolution: "ambiguous" | "unresolved";
  confidence: "low";
  candidateTargets?: string[];
  path: string;
  line: number;
  category: "ambiguous-dynamic-target" | "unresolved-dynamic-target";
  detail: string;
}

export interface DynamicResolutionResult {
  relations: DynamicRelationCandidate[];
  unresolved: DynamicResolutionIssue[];
}

export interface DynamicResolverContext {
  path: string;
  content: string;
  astFile: AstFileResult;
}

export type DynamicResolverOutput = {
  relations: Array<Omit<DynamicRelationCandidate, "resolverId" | "resolverVersion" | "strategy">>;
  unresolved: Array<Omit<DynamicResolutionIssue, "resolverId" | "resolverVersion" | "strategy">>;
};

/** 可独立注册或替换的动态关系解析策略。 */
export interface DynamicResolver {
  id: string;
  version: string;
  strategy: DynamicRelationCandidate["strategy"];
  resolve(context: DynamicResolverContext): DynamicResolverOutput;
}

function lineAt(source: string, offset: number): number {
  let line = 1;
  for (let index = 0; index < offset; index += 1) {
    if (source.charCodeAt(index) === 10) line += 1;
  }
  return line;
}

function findOwner(symbols: AstSymbol[], line: number): AstSymbol | undefined {
  return symbols
    .filter((symbol) => symbol.startLine <= line && symbol.endLine >= line)
    .sort((left, right) =>
      (left.endLine - left.startLine) - (right.endLine - right.startLine) ||
      left.qualifiedName.localeCompare(right.qualifiedName))[0];
}

function findTargets(symbols: AstSymbol[], name: string): AstSymbol[] {
  return symbols.filter((symbol) =>
    symbol.name === name || symbol.qualifiedName === name ||
    symbol.qualifiedName.endsWith("::" + name) || symbol.qualifiedName.endsWith("." + name));
}

function addIssue(
  unresolved: DynamicResolverOutput["unresolved"],
  path: string,
  line: number,
  detail: string,
  ambiguous: boolean,
  candidateTargets?: string[],
): void {
  unresolved.push({
    resolution: ambiguous ? "ambiguous" : "unresolved",
    confidence: "low",
    ...(candidateTargets?.length ? { candidateTargets: [...candidateTargets].sort() } : {}),
    path, line,
    category: ambiguous ? "ambiguous-dynamic-target" : "unresolved-dynamic-target",
    detail,
  });
}

function resolveFunctionPointers(context: DynamicResolverContext): DynamicResolverOutput {
  const { path, content, astFile } = context;
  const relations: DynamicResolverOutput["relations"] = [];
  const unresolved: DynamicResolverOutput["unresolved"] = [];
  const pointerTargets = new Map<string, Set<string>>();
  const pointerDeclarations = new Set<string>();

  const pointerDeclaration = /\(\s*\*\s*([A-Za-z_$][\w$]*)\s*\)\s*\([^;{}]*\)\s*(?:=\s*&?\s*([A-Za-z_$][\w$]*(?:::\w+)*)\s*)?;/g;
  let declaration: RegExpExecArray | null;
  while ((declaration = pointerDeclaration.exec(content)) !== null) {
    const variable = declaration[1];
    if (!variable) continue;
    pointerDeclarations.add(variable);
    const target = declaration[2];
    if (target) {
      const targets = pointerTargets.get(variable) ?? new Set<string>();
      targets.add(target);
      pointerTargets.set(variable, targets);
    }
  }

  for (const variable of pointerDeclarations) {
    const assignment = new RegExp("\\b" + variable + "\\s*=\\s*&?([A-Za-z_$][\\w$]*(?:::\\w+)*)\\s*;", "g");
    let match: RegExpExecArray | null;
    while ((match = assignment.exec(content)) !== null) {
      const target = match[1];
      if (!target) continue;
      const targets = pointerTargets.get(variable) ?? new Set<string>();
      targets.add(target);
      pointerTargets.set(variable, targets);
    }
  }

  for (const variable of pointerDeclarations) {
    const call = new RegExp("\\b" + variable + "\\s*\\(", "g");
    let match: RegExpExecArray | null;
    while ((match = call.exec(content)) !== null) {
      const line = lineAt(content, match.index);
      const names = [...(pointerTargets.get(variable) ?? [])];
      if (names.length !== 1) {
        addIssue(unresolved, path, line,
          "函数指针 " + variable + " 在当前文件中有 " + names.length + " 个静态赋值目标；不能选择唯一目标。",
          names.length > 1, names);
        continue;
      }
      const targets = findTargets(astFile.symbols, names[0]!);
      if (targets.length !== 1) {
        addIssue(unresolved, path, line,
          "函数指针 " + variable + " 的目标 " + names[0] + " 未能绑定到唯一 AST 符号。",
          targets.length > 1);
        continue;
      }
      const caller = findOwner(astFile.symbols, line);
      relations.push({
        resolution: "inferred", path, line, ...(caller ? { caller } : {}), target: targets[0]!,
        relation: "calls", confidence: "medium",
        detail: "函数指针存在唯一的文件内静态赋值候选；仍需检查别名、控制流和运行时重绑定。",
      });
    }
  }

  return { relations, unresolved };
}

function resolveCallbackRegistrations(context: DynamicResolverContext): DynamicResolverOutput {
  const { path, content, astFile } = context;
  const relations: DynamicResolverOutput["relations"] = [];
  const unresolved: DynamicResolverOutput["unresolved"] = [];
  const callbackCall = /\b(addEventListener|addListener|subscribe|subscribeTo|on|once|then|catch|finally)\s*\(([^;\n]{1,240})\)/g;
  let callback: RegExpExecArray | null;
  while ((callback = callbackCall.exec(content)) !== null) {
    const method = callback[1] ?? "";
    const args = (callback[2] ?? "").replace(/"[^"]*"|'[^']*'/g, " ");
    const identifiers = [...args.matchAll(/[A-Za-z_$][\w$]*/g)].map((item) => item[0]);
    const targetName = identifiers.at(-1);
    if (!targetName) continue;
    const targets = findTargets(astFile.symbols, targetName);
    const line = lineAt(content, callback.index);
    if (targets.length !== 1) {
      addIssue(unresolved, path, line,
        "回调注册 " + method + " 的末尾参数 " + targetName + " 未能绑定到唯一 AST 符号。",
        targets.length > 1, targets.map((target) => target.qualifiedName));
      continue;
    }
    const caller = findOwner(astFile.symbols, line);
    relations.push({
      resolution: "inferred", path, line, ...(caller ? { caller } : {}), target: targets[0]!,
      relation: "invokes", confidence: "low",
      detail: "识别到回调注册参数；仅表示注册候选，不证明事件触发或回调实际执行。",
    });
  }

  return { relations, unresolved };
}

export const DEFAULT_DYNAMIC_RESOLVERS: readonly DynamicResolver[] = Object.freeze([
  {
    id: "function-pointer-static",
    version: "1.0.0",
    strategy: "function-pointer",
    resolve: resolveFunctionPointers,
  },
  {
    id: "callback-registration-static",
    version: "1.0.0",
    strategy: "callback-registration",
    resolve: resolveCallbackRegistrations,
  },
]);

/**
 * 按注册顺序执行动态 Resolver，并合并结果。
 * 调用方可传入自定义策略列表；未由策略证明的目标必须留在 unresolved。
 */
export function analyzeDynamicRelations(
  path: string,
  content: string,
  astFile: AstFileResult,
  resolvers: readonly DynamicResolver[] = DEFAULT_DYNAMIC_RESOLVERS,
): DynamicResolutionResult {
  const context = { path, content, astFile };
  const relations: DynamicRelationCandidate[] = [];
  const unresolved: DynamicResolutionIssue[] = [];

  for (const resolver of resolvers) {
    const result = resolver.resolve(context);
    for (const candidate of result.relations) {
      relations.push({
        ...candidate,
        resolverId: resolver.id,
        resolverVersion: resolver.version,
        strategy: resolver.strategy,
      });
    }
    for (const issue of result.unresolved) {
      unresolved.push({
        ...issue,
        resolverId: resolver.id,
        resolverVersion: resolver.version,
        strategy: resolver.strategy,
      });
    }
  }

  const unique = new Map<string, DynamicRelationCandidate>();
  for (const relation of relations) {
    const key = [relation.path, relation.line, relation.relation, relation.strategy,
      relation.caller?.qualifiedName ?? "", relation.target.qualifiedName].join(":");
    unique.set(key, relation);
  }
  return {
    relations: [...unique.values()].sort((left, right) =>
      left.path.localeCompare(right.path) || left.line - right.line ||
      left.target.qualifiedName.localeCompare(right.target.qualifiedName)),
    unresolved: unresolved.sort((left, right) =>
      left.path.localeCompare(right.path) || left.line - right.line || left.detail.localeCompare(right.detail)),
  };
}
