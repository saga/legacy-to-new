import { createHash } from "node:crypto";
import { dirname, posix } from "node:path";
import type { AstExportBinding, AstModuleBinding, AstSnapshot } from "./ast.js";
import { resolvePythonModulePath } from "../languages/python-modules.js";
import type { DiscoverySnapshot, ScannedFile } from "./scanner.js";

export interface KnowledgeEntity {
  id: string;
  type: "file" | "symbol" | "package" | "external_reference";
  name: string;
  aliases: string[];
  description: string;
  source?: { path: string; startLine?: number; endLine?: number; parser: string };
  provenance: { method: "ast" | "manifest" | "import-resolution"; confidence: "high" | "medium" };
  /** 文件实体保留模块公开导出，供跨分片合并后重新解析。 */
  moduleExports?: AstExportBinding[];
  /** 通用模块导出策略，由语言适配器归一化后供图解析器使用。 */
  moduleExportPolicy?: "public" | "restricted" | "unknown";
}
export interface KnowledgeRelation {
  id: string;
  source: string;
  target: string;
  type: "contains" | "imports" | "depends_on" | "calls";
  evidence: {
    path: string;
    line?: number;
    resolution?: "resolved" | "syntactic" | "inferred" | "ambiguous" | "unresolved";
    candidateTargetIds?: string[];
    detail?: string;
    moduleBindings?: AstModuleBinding[];
    moduleKind?: string;
    resolver?: { id: string; version: string; strategy: string };
  };
  confidence: "high" | "medium" | "low";
}
export interface EntityGraph {
  schemaVersion: 1;
  generatedAt: string;
  generator: "deterministic-ast-entity-graph";
  entities: KnowledgeEntity[];
  relations: KnowledgeRelation[];
  aliasIndex: Record<string, string[]>;
  stats: { entities: number; relations: number; files: number; symbols: number; unresolvedImports: number };
}
function stableId(kind: string, value: string): string {
  return kind + "_" + createHash("sha256").update(kind + ":" + value).digest("hex").slice(0, 24);
}
function packageName(specifier: string): string {
  return specifier.startsWith("@") ? specifier.split("/").slice(0, 2).join("/") : (specifier.split("/")[0] ?? specifier);
}
function resolveCopybook(fromPath: string, specifier: string, paths: Set<string>): string | undefined {
  const name = specifier.replace(/\.(?:cpy|cbl|cob|cobol)$/i, "").replace(/^["']|["']$/g, "").toUpperCase();
  const candidates = [...paths].filter((path) => {
    const extension = path.slice(path.lastIndexOf(".")).toLowerCase();
    if (extension !== ".cpy") return false;
    const base = path.slice(path.lastIndexOf("/") + 1, path.lastIndexOf(".")).toUpperCase();
    return base === name;
  });
  const sibling = candidates.find((path) => dirname(path) === dirname(fromPath));
  if (sibling) return sibling;
  return candidates.length === 1 ? candidates[0] : undefined;
}

function resolveRelativeImport(fromPath: string, specifier: string, paths: Set<string>): string | undefined {
  if (!specifier.startsWith(".")) return undefined;
  const candidate = posix.normalize(posix.join(dirname(fromPath), specifier));
  for (const suffix of ["", ".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".py", ".pyi",
    "/index.ts", "/index.js", "/__init__.py"]) {
    const resolved = candidate + suffix;
    if (paths.has(resolved)) return resolved;
  }
  return undefined;
}

function resolveModulePath(language: string, fromPath: string, specifier: string, paths: Set<string>): string | undefined {
  return language === "python"
    ? resolvePythonModulePath(fromPath, specifier, paths)
    : resolveRelativeImport(fromPath, specifier, paths);
}

function resolveQuotedInclude(fromPath: string, specifier: string, paths: Set<string>): string | undefined {
  const candidate = posix.normalize(posix.join(dirname(fromPath), specifier));
  const suffixes = ["", ".h", ".hh", ".hpp", ".hxx", ".inc"];
  for (const suffix of suffixes) {
    const resolved = candidate + suffix;
    if (paths.has(resolved)) return resolved;
  }
  return undefined;
}

/**
 * 根据显式模块绑定解析函数调用。
 * 根据 AST 语言适配器输出的统一 import/export contract 解析模块调用。
 * 没有明确绑定信息的语言继续保留低置信度 inferred，不做强绑定。
 */
function resolveCallRelations(
  entityMap: Map<string, KnowledgeEntity>,
  relations: readonly KnowledgeRelation[],
): KnowledgeRelation[] {
  const filesByPath = new Map<string, KnowledgeEntity>();
  const symbolsByPath = new Map<string, KnowledgeEntity[]>();
  for (const entity of entityMap.values()) {
    if (entity.type === "file" && entity.source?.path) filesByPath.set(entity.source.path, entity);
    if (entity.type === "symbol" && entity.source?.path) {
      const items = symbolsByPath.get(entity.source.path) ?? [];
      items.push(entity);
      symbolsByPath.set(entity.source.path, items);
    }
  }

  interface ModuleImport {
    path: string;
    kind: string;
    bindings?: AstModuleBinding[];
  }
  const importsByPath = new Map<string, ModuleImport[]>();
  for (const relation of relations) {
    if (relation.type !== "imports") continue;
    const source = entityMap.get(relation.source);
    const target = entityMap.get(relation.target);
    const fromPath = source?.source?.path;
    const toPath = target?.source?.path;
    if (!fromPath || !toPath) continue;
    const values = importsByPath.get(fromPath) ?? [];
    values.push({
      path: toPath,
      kind: relation.evidence.moduleKind ?? "import",
      ...(relation.evidence.moduleBindings ? { bindings: relation.evidence.moduleBindings } : {}),
    });
    importsByPath.set(fromPath, values);
  }
  for (const values of importsByPath.values()) {
    values.sort((left, right) => left.path.localeCompare(right.path) || left.kind.localeCompare(right.kind));
  }

  const ownerOf = (name: string): string => {
    const normalized = name.replace(/::/g, ".");
    const separator = normalized.lastIndexOf(".");
    return separator < 0 ? "" : normalized.slice(0, separator);
  };
  const scopesFor = (source: KnowledgeEntity | undefined): Set<string> => {
    const scopes = new Set<string>();
    if (source?.type !== "symbol") return scopes;
    let current = source.name.replace(/::/g, ".");
    while (current.includes(".")) {
      current = current.slice(0, current.lastIndexOf("."));
      scopes.add(current);
    }
    return scopes;
  };
  const matches = (
    path: string, callee: string, scopes: Set<string>, imported = false, qualified = false,
  ): KnowledgeEntity[] => (symbolsByPath.get(path) ?? []).filter((symbol) => {
    const normalizedName = symbol.name.replace(/::/g, ".");
    const simpleName = normalizedName.split(".").at(-1) ?? normalizedName;
    if (qualified) return normalizedName === callee || symbol.aliases.includes(callee);
    if (simpleName !== callee && !symbol.aliases.includes(callee)) return false;
    const owner = ownerOf(symbol.name);
    if (imported) return owner.length === 0;
    return owner.length === 0 || scopes.has(owner);
  });
  const uniqueEntities = (items: KnowledgeEntity[]): KnowledgeEntity[] =>
    [...new Map(items.map((item) => [item.id, item])).values()]
      .sort((left, right) => left.id.localeCompare(right.id));

  const resolveExported = (
    modulePath: string,
    exportName: string,
    visited = new Set<string>(),
  ): KnowledgeEntity[] => {
    const key = modulePath + "::" + exportName;
    if (visited.has(key)) return [];
    const nextVisited = new Set(visited);
    nextVisited.add(key);
    const file = filesByPath.get(modulePath);
    if (!file || file.moduleExportPolicy === "unknown") return [];

    const exported = (file.moduleExports ?? []).filter((item) => item.exportedName === exportName);
    const reExports = (importsByPath.get(modulePath) ?? []).filter((item) => item.kind === "re-export");
    const starReExports = reExports.filter((item) =>
      (item.bindings ?? []).some((binding) => binding.kind === "star"));
    if (file.moduleExportPolicy === "restricted" && !exported.length) return [];
    if (!exported.length && !reExports.length) return [];

    const local = exported.flatMap((item) => matches(modulePath, item.localName, new Set(), true));
    const explicitForwarded: KnowledgeEntity[] = [];
    for (const reExport of reExports) {
      for (const binding of reExport.bindings ?? []) {
        if (binding.kind === "star" || binding.kind === "namespace") continue;
        if (binding.exportedName === exportName) {
          if (binding.targetResolution === "declaration") {
            explicitForwarded.push(...matches(reExport.path, binding.importedName, new Set(), true));
          }
          explicitForwarded.push(...resolveExported(reExport.path, binding.importedName, nextVisited));
        }
      }
    }
    const explicit = uniqueEntities([...local, ...explicitForwarded]);
    if (explicit.length) return explicit;
    const starForwarded = starReExports.flatMap((item) =>
      resolveExported(item.path, exportName, nextVisited));
    return uniqueEntities(starForwarded);
  };

  const resolveNamespaceMember = (
    modulePath: string,
    namespaceName: string,
    memberName: string,
    visited = new Set<string>(),
  ): KnowledgeEntity[] => {
    const key = modulePath + "::namespace::" + namespaceName + "::" + memberName;
    if (visited.has(key)) return [];
    const nextVisited = new Set(visited);
    nextVisited.add(key);
    const reExports = (importsByPath.get(modulePath) ?? []).filter((item) => item.kind === "re-export");
    const forwarded: KnowledgeEntity[] = [];
    for (const reExport of reExports) {
      for (const binding of reExport.bindings ?? []) {
        if (binding.kind === "namespace" && binding.exportedName === namespaceName) {
          forwarded.push(...resolveExported(reExport.path, memberName, nextVisited));
        }
      }
    }
    return uniqueEntities(forwarded);
  };

  interface ImportedResolution {
    candidates: KnowledgeEntity[];
    attempted: boolean;
    resolverStrategy: string;
    detail: string;
  }
  const resolveImportedCall = (sourcePath: string, callee: string): ImportedResolution => {
    const imports = importsByPath.get(sourcePath) ?? [];
    const candidates: KnowledgeEntity[] = [];
    const strategies = new Set<string>();
    let attempted = false;
    const calleeParts = callee.split(".");
    const namespaceCall = calleeParts.length > 1;
    const namespaceName = calleeParts[0]!;
    const namespaceMembers = calleeParts.slice(1);

    for (const item of imports) {
      if (item.bindings === undefined) continue;
      for (const binding of item.bindings) {
        if (namespaceCall && binding.kind === "namespace" && binding.localName === namespaceName) {
          const memberPath = binding.memberPath ?? [];
          const matchesPath = memberPath.every((part, index) => namespaceMembers[index] === part);
          const targetParts = namespaceMembers.slice(memberPath.length);
          if (!matchesPath || targetParts.length === 0) continue;
          attempted = true;
          const targetName = targetParts.join(".");
          if (binding.targetResolution === "declaration") {
            strategies.add("namespace-declaration-import");
            candidates.push(...matches(item.path, targetName, new Set(), true, targetName.includes(".")));
          }
          candidates.push(...resolveExported(item.path, targetName));
        } else if (namespaceCall && binding.kind === "named" && binding.localName === namespaceName) {
          attempted = true;
          strategies.add("namespace-re-export");
          candidates.push(...resolveNamespaceMember(item.path, binding.importedName, namespaceMembers.join(".")));
        } else if (!namespaceCall && binding.kind === "star" && binding.localName === "*") {
          attempted = true;
          strategies.add("star-export-import");
          candidates.push(...resolveExported(item.path, callee));
        } else if (!namespaceCall && binding.kind !== "namespace" && binding.kind !== "star" &&
            binding.localName === callee) {
          attempted = true;
          const hasReExportChain = (importsByPath.get(item.path) ?? []).some((nested) => nested.kind === "re-export");
          if (binding.targetResolution === "declaration") {
            strategies.add("explicit-declaration-import");
            candidates.push(...matches(item.path, binding.importedName, new Set(), true));
          }
          candidates.push(...resolveExported(item.path, binding.importedName));
          if (binding.targetResolution !== "declaration") {
            strategies.add(hasReExportChain
              ? (binding.kind === "default" ? "default-import-reexport-chain" : "named-import-reexport-chain")
              : (binding.kind === "default" ? "default-import" : "named-export-import"));
          }
        }
      }
    }
    if (attempted) {
      const unique = uniqueEntities(candidates);
      return {
        candidates: unique,
        attempted: true,
        resolverStrategy: [...strategies].sort().join("+") || "module-import-binding",
        detail: unique.length
          ? "Import binding and public export visibility were resolved through the module graph."
          : "Import binding exists, but its target is not exported or cannot be resolved through the re-export chain.",
      };
    }

    // 没有显式模块绑定合同的旧语言，保留文件内同名候选作为 inferred。
    const legacyImports = imports.filter((item) => item.bindings === undefined);
    if (legacyImports.length) {
      const imported = legacyImports.flatMap((item) => matches(item.path, callee, new Set(), true));
      const unique = uniqueEntities(imported);
      return {
        candidates: unique,
        attempted: unique.length > 0,
        resolverStrategy: "same-name-import-heuristic",
        detail: unique.length
          ? "Unique same-name target in a directly imported file; language-specific visibility and alias semantics are not modeled."
          : "No unique symbol match was found in directly imported files.",
      };
    }
    return { candidates: [], attempted: false, resolverStrategy: "no-import-binding", detail: "No matching import binding was found." };
  };

  const resolved: KnowledgeRelation[] = [];
  for (const relation of relations) {
    if (relation.type !== "calls" || entityMap.get(relation.target)?.type !== "external_reference") {
      resolved.push(relation);
      continue;
    }
    const source = entityMap.get(relation.source);
    const sourcePath = source?.source?.path ?? relation.evidence.path;
    const external = entityMap.get(relation.target);
    const callee = external?.name.trim() ?? "";
    if (!sourcePath || !callee || !/^[A-Za-z_$][A-Za-z0-9_$.]*$/.test(callee)) {
      resolved.push({
        ...relation,
        evidence: {
          ...relation.evidence,
          resolution: "unresolved",
          resolver: { id: "entity-graph-call-resolver", version: "1.0.0", strategy: "unsupported-call-form" },
          detail: "Call target is indirect, computed, or outside the supported static module binding forms.",
        },
        confidence: "low",
      });
      continue;
    }

    const scopes = scopesFor(source);
    const local = !callee.includes(".") ? matches(sourcePath, callee, scopes) : [];
    let candidate: KnowledgeEntity | undefined;
    let candidateTargetIds: string[] | undefined;
    let resolution: KnowledgeRelation["evidence"]["resolution"] = "unresolved";
    let resolverStrategy = "unresolved-call-binding";
    let resolverId = "entity-graph-call-resolver";
    let detail = "No unique same-file or visible imported symbol candidate was found.";
    if (local.length === 1) {
      candidate = local[0];
      resolution = "resolved";
      resolverStrategy = "same-file-symbol-binding";
      detail = "Unique same-file symbol match by unqualified callee name.";
    } else if (local.length > 1) {
      resolution = "ambiguous";
      resolverStrategy = "same-file-overload-detection";
      candidateTargetIds = local.map((item) => item.id).sort();
      detail = "Multiple same-file declarations share this name; overload or dispatch resolution is unavailable.";
    } else {
      const imported = resolveImportedCall(sourcePath, callee);
      const candidates = imported.candidates;
      resolverStrategy = imported.resolverStrategy;
      if (imported.resolverStrategy !== "same-name-import-heuristic" && imported.resolverStrategy !== "no-import-binding") {
        resolverId = "module-export-call-resolver";
      }
      if (candidates.length === 1) {
        candidate = candidates[0];
        const hasBindingMetadata = (importsByPath.get(sourcePath) ?? []).some((item) =>
          item.bindings !== undefined && (
            item.bindings.some((binding) =>
              binding.localName === callee ||
              binding.kind === "star" ||
              (binding.kind === "namespace" && callee.startsWith(binding.localName + ".")) ||
              (binding.kind === "named" && callee.includes(".") && callee.startsWith(binding.localName + "."))
            )
          ));
        resolution = hasBindingMetadata ? "resolved" : "inferred";
        detail = imported.detail;
      } else if (candidates.length > 1) {
        resolution = "ambiguous";
        candidateTargetIds = candidates.map((item) => item.id).sort();
        detail = "Multiple visible imported declarations match this binding; no target was selected.";
      } else {
        resolution = "unresolved";
        detail = imported.detail;
      }
    }

    const targetId = candidate?.id ?? relation.target;
    const evidence = {
      ...relation.evidence,
      resolution,
      resolver: { id: resolverId, version: "1.0.0", strategy: resolverStrategy },
      detail,
      ...(candidateTargetIds ? { candidateTargetIds } : {}),
    };
    resolved.push({
      ...relation,
      id: stableId("rel", relation.source + ":calls:" + targetId + ":" + (relation.evidence.line ?? 0)),
      target: targetId,
      evidence,
      confidence: resolution === "resolved" ? "high" : resolution === "inferred" ? "medium" : "low",
    });
  }
  return resolved.sort((left, right) => left.id.localeCompare(right.id));
}

export function buildEntityGraph(snapshot: DiscoverySnapshot, ast: AstSnapshot, resolutionFiles: readonly ScannedFile[] = snapshot.files): EntityGraph {
  const entities = new Map<string, KnowledgeEntity>();
  const relations = new Map<string, KnowledgeRelation>();
  const aliasIndex: Record<string, string[]> = Object.create(null) as Record<string, string[]>;
  const paths = new Set(resolutionFiles.map((file) => file.path));
  const fileIds = new Map<string, string>();
  const symbolIds = new Map<string, Array<{ id: string; startLine: number; endLine: number }>>();
  const addEntity = (entity: KnowledgeEntity): void => {
    entities.set(entity.id, entity);
    for (const label of [entity.name, ...entity.aliases]) {
      const values = aliasIndex[label] ?? [];
      if (!values.includes(entity.id)) values.push(entity.id);
      aliasIndex[label] = values;
    }
  };
  const addRelation = (relation: KnowledgeRelation): void => { relations.set(relation.id, relation); };
  for (const file of snapshot.files) {
    const id = stableId("file", file.path);
    fileIds.set(file.path, id);
    addEntity({ id, type: "file", name: file.path, aliases: [],
      description: file.language + " source / configuration file.",
      source: { path: file.path, parser: "file-inventory" },
      provenance: { method: "manifest", confidence: "high" } });
  }

  const ensureFileEntity = (path: string): string => {
    const existing = fileIds.get(path);
    if (existing) return existing;
    const id = stableId("file", path);
    fileIds.set(path, id);
    addEntity({ id, type: "file", name: path, aliases: [], description: "Referenced source file.",
      source: { path, parser: "file-inventory" }, provenance: { method: "manifest", confidence: "high" } });
    return id;
  };
  for (const parsed of ast.files) {
    const sourceId = fileIds.get(parsed.path);
    if (!sourceId) continue;
    const sourceFile = entities.get(sourceId);
    if (sourceFile && parsed.exports) sourceFile.moduleExports = parsed.exports.map((item) => ({ ...item }));
    if (sourceFile && parsed.moduleExportPolicy) sourceFile.moduleExportPolicy = parsed.moduleExportPolicy;
    for (const symbol of parsed.symbols) {
      // A qualified name is not a unique identity in C++/Java and other overloaded languages.
      // Keep each declaration by source range; otherwise overloads silently overwrite one another.
      const key = parsed.path + "#" + symbol.qualifiedName;
      const id = stableId("symbol", [parsed.path, symbol.qualifiedName, symbol.kind,
        symbol.startLine, symbol.endLine].join("#"));
      const declarations = symbolIds.get(key) ?? [];
      declarations.push({ id, startLine: symbol.startLine, endLine: symbol.endLine });
      symbolIds.set(key, declarations);
      addEntity({ id, type: "symbol", name: symbol.qualifiedName,
        aliases: symbol.name === symbol.qualifiedName ? [] : [symbol.name],
        description: symbol.kind + " declared in " + parsed.path,
        source: { path: parsed.path, startLine: symbol.startLine, endLine: symbol.endLine, parser: parsed.parser },
        provenance: { method: "ast", confidence: "high" } });
      addRelation({ id: stableId("rel", sourceId + ":contains:" + id), source: sourceId, target: id,
        type: "contains", evidence: {
          path: parsed.path, line: symbol.startLine, resolution: "resolved",
          resolver: { id: "tree-sitter-entity-graph", version: "1.0.0", strategy: "symbol-containment" },
        }, confidence: "high" });
    }
    for (const item of parsed.imports) {
      const isCobolCopy = parsed.language === "cobol" || item.kind === "copy";
      const isQuotedInclude = item.kind === "quoted-include";
      const moduleKind = item.kind;
      const moduleBindings = (item.bindings ?? []).map((binding) => ({ ...binding }));
      const resolvedPath = isCobolCopy
        ? resolveCopybook(parsed.path, item.specifier, paths)
        : isQuotedInclude
          ? resolveQuotedInclude(parsed.path, item.specifier, paths)
          : resolveModulePath(parsed.language, parsed.path, item.specifier, paths);
      if (resolvedPath) {
        const targetId = ensureFileEntity(resolvedPath);
        if (targetId) addRelation({ id: stableId("rel", sourceId + ":imports:" + targetId + ":" + item.line),
          source: sourceId, target: targetId, type: "imports",
          evidence: {
            path: parsed.path, line: item.line,
            ...(isCobolCopy ? {
              resolution: "inferred" as const,
              detail: "COPY target matched the repository inventory; compiler SYSLIB search order and REPLACING semantics were not evaluated.",
            } : { resolution: "resolved" as const, detail: isQuotedInclude
              ? "Quoted C/C++ include resolved against the including file directory."
              : "Relative source import resolved against the repository inventory." }),
            resolver: {
              id: isCobolCopy ? "copybook-import-resolver" : "relative-module-resolver",
              version: "1.0.0",
              strategy: isCobolCopy ? "copybook-name-match" : "relative-module-path",
            },
            ...(item.bindings ? { moduleBindings, moduleKind } : {}),
          },
          confidence: isCobolCopy ? "medium" : "high" });
      } else {
        const unresolvedRelative = item.specifier.startsWith(".");
        const unresolvedCopybook = isCobolCopy;
        const unresolvedQuoteInclude = isQuotedInclude;
        const type = unresolvedRelative || unresolvedCopybook || unresolvedQuoteInclude ? "external_reference" : "package";
        const targetId = stableId(type, item.specifier);
        if (!entities.has(targetId)) addEntity({ id: targetId, type, name: item.specifier,
          aliases: packageName(item.specifier) === item.specifier ? [] : [packageName(item.specifier)],
          description: unresolvedCopybook ? "COBOL COPY target is not present in the scanned Copybook inventory."
            : unresolvedRelative ? "Unresolved relative import; requires resolution."
              : "External dependency referenced by source import.",
          provenance: { method: "import-resolution", confidence: unresolvedRelative ? "medium" : "high" } });
        addRelation({ id: stableId("rel", sourceId + ":depends_on:" + targetId + ":" + item.line),
          source: sourceId, target: targetId, type: "depends_on",
          evidence: {
            path: parsed.path, line: item.line,
            resolution: unresolvedRelative || unresolvedCopybook || unresolvedQuoteInclude ? "unresolved" : "syntactic",
            resolver: {
              id: unresolvedCopybook ? "copybook-import-resolver" : "module-import-resolver",
              version: "1.0.0",
              strategy: unresolvedCopybook ? "copybook-inventory-lookup" : "unresolved-or-external-module",
            },
            detail: unresolvedRelative || unresolvedCopybook || unresolvedQuoteInclude
              ? "Import target is absent from the scanned source inventory."
              : "External package, module, or system header was extracted from a source import; installation/linkage was not verified.",
          },
          confidence: unresolvedRelative || unresolvedCopybook || unresolvedQuoteInclude ? "low" : "medium" });
      }
      for (const candidate of item.moduleCandidates ?? []) {
        const candidatePath = resolveModulePath(parsed.language, parsed.path, candidate.specifier, paths);
        if (!candidatePath) continue;
        const packagePath = resolveModulePath(parsed.language, parsed.path, item.specifier, paths);
        const packageAst = packagePath ? ast.files.find((file) => file.path === packagePath) : undefined;
        const localMemberExists = packageAst?.symbols.some((symbol) =>
          symbol.qualifiedName === symbol.name && symbol.name === candidate.binding.importedName) ||
          packageAst?.imports.some((entry) => entry.moduleLevel && entry.bindings?.some((binding) =>
            binding.kind === "named" && binding.localName === candidate.binding.importedName));
        if (localMemberExists) continue;
        const targetId = ensureFileEntity(candidatePath);
        addRelation({
          id: stableId("rel", sourceId + ":submodule-import:" + targetId + ":" + item.line + ":" + candidate.binding.localName),
          source: sourceId,
          target: targetId,
          type: "imports",
          evidence: {
            path: parsed.path,
            line: item.line,
            resolution: "inferred",
            detail: "from-list 对应的仓库子模块文件存在；Python 包属性优先级和运行时 from-list 副作用未执行。",
            moduleBindings: [{ ...candidate.binding }],
            moduleKind: "import",
            resolver: {
              id: "package-submodule-resolver",
              version: "1.0.0",
              strategy: "from-list-submodule-candidate",
            },
          },
          confidence: "medium",
        });
      }
    }
    for (const call of parsed.calls) {
      const sourceKey = call.owner ? parsed.path + "#" + call.owner : undefined;
      const ownerCandidates = sourceKey ? symbolIds.get(sourceKey) ?? [] : [];
      const containingOwners = ownerCandidates.filter((candidate) =>
        call.line >= candidate.startLine && call.line <= candidate.endLine);
      const fromId = containingOwners.length === 1 ? containingOwners[0]!.id : sourceId;
      const targetId = stableId("external_reference", call.callee.trim().toUpperCase());
      if (!entities.has(targetId)) addEntity({ id: targetId, type: "external_reference", name: call.callee, aliases: [],
        description: "Syntactic call target; semantic resolution has not been performed.",
        provenance: { method: "ast", confidence: "medium" } });
      addRelation({ id: stableId("rel", fromId + ":calls:" + targetId + ":" + call.line),
        source: fromId, target: targetId, type: "calls",
        evidence: {
          path: parsed.path, line: call.line, resolution: "syntactic",
          resolver: { id: "tree-sitter-ast", version: "1.0.0", strategy: "call-expression-extraction" },
          detail: "Tree-sitter call expression; binding has not yet been resolved.",
        }, confidence: "medium" });
    }
  }

  // Preserve inventory-only files (for example SQL/JCL/configuration files) even when
  // they are not assigned to an AST shard.
  for (const file of snapshot.files) {
    const id = stableId("file", file.path);
    if (!entities.has(id)) {
      entities.set(id, {
        id, type: "file", name: file.path, aliases: [],
        description: file.language + " source / configuration file.",
        source: { path: file.path, parser: "file-inventory" },
        provenance: { method: "manifest", confidence: "high" },
      });
    }
  }
  const relationList = resolveCallRelations(entities, [...relations.values()]);
  const entityList = [...entities.values()].sort((a, b) => a.id.localeCompare(b.id));
  const resolvedAliasIndex: Record<string, string[]> = Object.create(null) as Record<string, string[]>;
  for (const entity of entityList) for (const label of [entity.name, ...entity.aliases]) {
    const values = resolvedAliasIndex[label] ?? [];
    if (!values.includes(entity.id)) values.push(entity.id);
    resolvedAliasIndex[label] = values;
  }
  for (const values of Object.values(resolvedAliasIndex)) values.sort();
  return { schemaVersion: 1, generatedAt: new Date().toISOString(), generator: "deterministic-ast-entity-graph",
    entities: entityList, relations: relationList,
    aliasIndex: Object.fromEntries(Object.entries(resolvedAliasIndex).sort(([a], [b]) => a.localeCompare(b))),
    stats: { entities: entityList.length, relations: relationList.length, files: snapshot.files.length,
      symbols: entityList.filter((entity) => entity.type === "symbol").length,
      unresolvedImports: entityList.filter((entity) => entity.type === "external_reference" &&
        entity.description.startsWith("Unresolved")).length } };
}


/** Merge independently cached shard graphs without reparsing unchanged source files. */
export function mergeEntityGraphs(graphs: readonly EntityGraph[], snapshot: DiscoverySnapshot): EntityGraph {
  const entities = new Map<string, KnowledgeEntity>();
  const relations = new Map<string, KnowledgeRelation>();
  for (const graph of graphs) {
    for (const entity of graph.entities) {
      const existing = entities.get(entity.id);
      if (entity.type === "file" && existing?.type === "file") {
        // 引用方分片会携带目标文件占位节点；后续合并不得用占位节点覆盖定义分片的导出表。
        const moduleExports = entity.moduleExports ?? existing.moduleExports;
        const moduleExportPolicy = entity.moduleExportPolicy ?? existing.moduleExportPolicy;
        entities.set(entity.id, {
          ...existing,
          ...entity,
          ...(moduleExports !== undefined ? { moduleExports: moduleExports.map((item) => ({ ...item })) } : {}),
          ...(moduleExportPolicy !== undefined ? { moduleExportPolicy } : {}),
        });
      } else {
        entities.set(entity.id, entity);
      }
    }
    for (const relation of graph.relations) relations.set(relation.id, relation);
  }
  // Keep inventory-only files (SQL, JCL, configuration, and unsupported languages) in the merged graph.
  for (const file of snapshot.files) {
    const id = stableId("file", file.path);
    if (!entities.has(id)) {
      entities.set(id, {
        id, type: "file", name: file.path, aliases: [],
        description: file.language + " source / configuration file.",
        source: { path: file.path, parser: "file-inventory" },
        provenance: { method: "manifest", confidence: "high" },
      });
    }
  }
  const relationList = resolveCallRelations(entities, [...relations.values()]);
  const entityList = [...entities.values()].sort((a, b) => a.id.localeCompare(b.id));
  const aliasIndex: Record<string, string[]> = Object.create(null) as Record<string, string[]>;
  for (const entity of entityList) {
    for (const label of [entity.name, ...entity.aliases]) {
      const values = aliasIndex[label] ?? [];
      if (!values.includes(entity.id)) values.push(entity.id);
      aliasIndex[label] = values;
    }
  }
  for (const values of Object.values(aliasIndex)) values.sort();
  return {
    schemaVersion: 1, generatedAt: new Date().toISOString(), generator: "deterministic-ast-entity-graph",
    entities: entityList, relations: relationList,
    aliasIndex: Object.fromEntries(Object.entries(aliasIndex).sort(([a], [b]) => a.localeCompare(b))),
    stats: {
      entities: entityList.length, relations: relationList.length, files: snapshot.files.length,
      symbols: entityList.filter((entity) => entity.type === "symbol").length,
      unresolvedImports: entityList.filter((entity) => entity.type === "external_reference" &&
        entity.description.startsWith("Unresolved")).length,
    },
  };
}
