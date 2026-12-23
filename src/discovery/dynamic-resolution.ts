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

function offsetAtLine(source: string, line: number): number {
  if (line <= 1) return 0;
  let offset = 0;
  for (let current = 1; current < line; current += 1) {
    const newline = source.indexOf("\n", offset);
    if (newline < 0) return source.length;
    offset = newline + 1;
  }
  return offset;
}

function ownerKey(owner: AstSymbol | undefined): string {
  return owner
    ? [owner.qualifiedName, owner.startLine, owner.endLine].join("#")
    : "<file>";
}

function sameOwner(left: AstSymbol | undefined, right: AstSymbol | undefined): boolean {
  return ownerKey(left) === ownerKey(right);
}

interface FunctionPointerBinding {
  variable: string;
  owner?: AstSymbol;
  ownerKey: string;
  startOffset: number;
  endOffset: number;
  targets: Set<string>;
}

function resolveFunctionPointers(context: DynamicResolverContext): DynamicResolverOutput {
  const { path, content, astFile } = context;
  const relations: DynamicResolverOutput["relations"] = [];
  const unresolved: DynamicResolverOutput["unresolved"] = [];
  const bindings = new Map<string, FunctionPointerBinding>();
  const globalBindings = new Map<string, FunctionPointerBinding>();

  const getBinding = (variable: string, owner: AstSymbol | undefined): FunctionPointerBinding | undefined =>
    owner
      ? bindings.get(ownerKey(owner) + "::" + variable) ?? globalBindings.get(variable)
      : globalBindings.get(variable);

  const pointerDeclaration = /\(\s*\*\s*([A-Za-z_$][\w$]*)\s*\)\s*\([^;{}]*\)\s*(?:=\s*&?\s*([A-Za-z_$][\w$]*(?:::\w+)*)\s*)?;/g;
  let declaration: RegExpExecArray | null;
  while ((declaration = pointerDeclaration.exec(content)) !== null) {
    const variable = declaration[1];
    if (!variable) continue;
    const line = lineAt(content, declaration.index);
    const owner = findOwner(astFile.symbols, line);
    const key = owner ? ownerKey(owner) + "::" + variable : variable;
    let binding = owner ? bindings.get(key) : globalBindings.get(variable);
    if (!binding) {
      const startOffset = owner ? offsetAtLine(content, owner.startLine) : 0;
      const endOffset = owner ? offsetAtLine(content, owner.endLine + 1) : content.length;
      binding = {
        variable,
        ...(owner ? { owner } : {}),
        ownerKey: ownerKey(owner),
        startOffset,
        endOffset,
        targets: new Set<string>(),
      };
      if (owner) bindings.set(key, binding);
      else globalBindings.set(variable, binding);
    }
    const target = declaration[2];
    if (target) binding.targets.add(target);
  }

  const allBindings = [...globalBindings.values(), ...bindings.values()];
  for (const binding of allBindings) {
    const range = content.slice(binding.startOffset, binding.endOffset);
    const assignment = new RegExp("\\b" + binding.variable + "\\s*=\\s*&?([A-Za-z_$][\\w$]*(?:::\\w+)*)\\s*;", "g");
    let match: RegExpExecArray | null;
    while ((match = assignment.exec(range)) !== null) {
      const absoluteOffset = binding.startOffset + match.index;
      const line = lineAt(content, absoluteOffset);
      const owner = findOwner(astFile.symbols, line);
      if (binding.owner) {
        if (!sameOwner(owner, binding.owner)) continue;
      } else if (owner && bindings.has(ownerKey(owner) + "::" + binding.variable)) {
        // 同名局部变量遮蔽文件级函数指针。
        continue;
      }
      const target = match[1];
      if (target) binding.targets.add(target);
    }
  }

  const calls = new Map<string, Array<{ line: number; owner?: AstSymbol }>>();
  const allVariableNames = new Set(allBindings.map((binding) => binding.variable));
  for (const variable of allVariableNames) {
    const call = new RegExp("\\b" + variable + "\\s*\\(", "g");
    let match: RegExpExecArray | null;
    while ((match = call.exec(content)) !== null) {
      const line = lineAt(content, match.index);
      const owner = findOwner(astFile.symbols, line);
      const binding = getBinding(variable, owner);
      if (!binding) continue;
      if (binding.owner && !sameOwner(owner, binding.owner)) continue;
      const values = calls.get(binding.ownerKey + "::" + variable) ?? [];
      values.push({ line, ...(owner ? { owner } : {}) });
      calls.set(binding.ownerKey + "::" + variable, values);
    }
  }

  for (const binding of allBindings) {
    const callSites = calls.get(binding.ownerKey + "::" + binding.variable) ?? [];
    const names = [...binding.targets].sort();
    for (const callSite of callSites) {
      if (names.length !== 1) {
        addIssue(unresolved, path, callSite.line,
          "函数指针 " + binding.variable + " 在所属作用域中有 " + names.length + " 个静态赋值目标；不能选择唯一目标。",
          names.length > 1, names);
        continue;
      }
      const targets = findTargets(astFile.symbols, names[0]!);
      if (targets.length !== 1) {
        addIssue(unresolved, path, callSite.line,
          "函数指针 " + binding.variable + " 的目标 " + names[0] + " 未能绑定到唯一 AST 符号。",
          targets.length > 1);
        continue;
      }
      const caller = callSite.owner;
      relations.push({
        resolution: "inferred", path, line: callSite.line, ...(caller ? { caller } : {}),
        target: targets[0]!, relation: "calls", confidence: "medium",
        detail: "函数指针在所属函数作用域中存在唯一的静态赋值候选；仍需检查块级遮蔽、跨函数别名、控制流和运行时重绑定。",
      });
    }
  }

  return { relations, unresolved };
}
function resolveCallbackRegistrations(
  context: DynamicResolverContext,
  methods: readonly string[],
): DynamicResolverOutput {
  const { path, content, astFile } = context;
  const relations: DynamicResolverOutput["relations"] = [];
  const unresolved: DynamicResolverOutput["unresolved"] = [];
  const methodPattern = methods.join("|");
  const callbackCall = new RegExp("\\b(" + methodPattern + ")\\s*\\(([^;\\n()]{1,240})\\)", "g");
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
      detail: "识别到 " + method + " 回调注册候选；仅表示注册候选，不证明事件触发或回调实际执行。",
    });
  }

  return { relations, unresolved };
}

/**
 * API 家族适配器的版本号表示本工具的识别规则版本，不代表用户项目实际安装的框架版本。
 * 源码中没有可靠的依赖版本证据时，不推断 DOM / Node.js / RxJS / Promise 实际运行版本。
 */
export const DEFAULT_DYNAMIC_RESOLVERS: readonly DynamicResolver[] = Object.freeze([
  {
    id: "function-pointer-static",
    version: "1.0.0",
    strategy: "function-pointer",
    resolve: resolveFunctionPointers,
  },
  {
    id: "dom-event-target-static",
    version: "1.0.0",
    strategy: "callback-registration",
    resolve: (context) => resolveCallbackRegistrations(context, ["addEventListener"]),
  },
  {
    id: "node-event-emitter-static",
    version: "1.0.0",
    strategy: "callback-registration",
    resolve: (context) => resolveCallbackRegistrations(context, ["addListener", "on", "once"]),
  },
  {
    id: "rxjs-subscription-static",
    version: "1.0.0",
    strategy: "callback-registration",
    resolve: (context) => resolveCallbackRegistrations(context, ["subscribe", "subscribeTo"]),
  },
  {
    id: "promise-chain-static",
    version: "1.0.0",
    strategy: "callback-registration",
    resolve: (context) => resolveCallbackRegistrations(context, ["then", "catch", "finally"]),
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
