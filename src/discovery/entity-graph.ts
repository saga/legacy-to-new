import { createHash } from "node:crypto";
import { dirname, posix } from "node:path";
import type { AstSnapshot } from "./ast.js";
import type { DiscoverySnapshot, ScannedFile } from "./scanner.js";

export interface KnowledgeEntity {
  id: string;
  type: "file" | "symbol" | "package" | "external_reference";
  name: string;
  aliases: string[];
  description: string;
  source?: { path: string; startLine?: number; endLine?: number; parser: string };
  provenance: { method: "ast" | "manifest" | "import-resolution"; confidence: "high" | "medium" };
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
 * Resolve only conservative, statically defensible call bindings.
 * Same-file unique names are resolved; a unique symbol in a directly imported file
 * is retained as inferred because import aliases/export visibility are not yet modeled.
 */
function resolveCallRelations(
  entityMap: Map<string, KnowledgeEntity>,
  relations: readonly KnowledgeRelation[],
): KnowledgeRelation[] {
  const fileIdByPath = new Map<string, string>();
  const symbolsByPath = new Map<string, KnowledgeEntity[]>();
  for (const entity of entityMap.values()) {
    if (entity.type === "file" && entity.source?.path) fileIdByPath.set(entity.source.path, entity.id);
    if (entity.type === "symbol" && entity.source?.path) {
      const items = symbolsByPath.get(entity.source.path) ?? [];
      items.push(entity);
      symbolsByPath.set(entity.source.path, items);
    }
  }
  const importsByPath = new Map<string, Set<string>>();
  for (const relation of relations) {
    if (relation.type !== "imports") continue;
    const source = entityMap.get(relation.source), target = entityMap.get(relation.target);
    const fromPath = source?.source?.path, toPath = target?.source?.path;
    if (!fromPath || !toPath) continue;
    const targets = importsByPath.get(fromPath) ?? new Set<string>();
    targets.add(toPath);
    importsByPath.set(fromPath, targets);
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
    path: string, callee: string, scopes: Set<string>, imported = false,
  ): KnowledgeEntity[] => (symbolsByPath.get(path) ?? []).filter((symbol) => {
    const simpleName = symbol.name.replace(/::/g, ".").split(".").at(-1) ?? symbol.name;
    if (simpleName !== callee && !symbol.aliases.includes(callee)) return false;
    const owner = ownerOf(symbol.name);
    if (imported) return owner.length === 0;
    return owner.length === 0 || scopes.has(owner);
  });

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
    // Qualified/member, indirect, and computed calls require language-specific dispatch analysis.
    if (!sourcePath || !/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(callee)) {
      resolved.push({ ...relation, evidence: { ...relation.evidence, resolution: "unresolved",
        detail: "Call target is qualified, indirect, computed, or otherwise outside conservative name binding." },
        confidence: "low" });
      continue;
    }
    const scopes = scopesFor(source);
    const local = matches(sourcePath, callee, scopes);
    let candidate: KnowledgeEntity | undefined;
    let resolution: KnowledgeRelation["evidence"]["resolution"] = "unresolved";
    let candidateTargetIds: string[] | undefined;
    let detail = "No unique same-file or direct-import symbol candidate was found.";
    if (local.length === 1) {
      candidate = local[0];
      resolution = "resolved";
      detail = "Unique same-file symbol match by unqualified callee name.";
    } else if (local.length > 1) {
      resolution = "ambiguous";
      candidateTargetIds = local.map((item) => item.id).sort();
      detail = "Multiple same-file symbols share this unqualified name; overload/dispatch resolution is unavailable.";
    } else {
      const importedPaths = [...(importsByPath.get(sourcePath) ?? [])].sort();
      const imported = importedPaths.flatMap((path) => matches(path, callee, scopes, true));
      const unique = [...new Map(imported.map((item) => [item.id, item])).values()];
      if (unique.length === 1) {
        candidate = unique[0];
        resolution = "inferred";
        detail = "Unique name match in a directly imported file; export visibility and import alias binding are not proven.";
      } else if (unique.length > 1) {
        resolution = "ambiguous";
        candidateTargetIds = unique.map((item) => item.id).sort();
        detail = "Multiple directly imported files contain matching symbols; import binding is not resolved.";
      }
    }
    const targetId = candidate?.id ?? relation.target;
    const evidence = {
      ...relation.evidence,
      resolution,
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
        type: "contains", evidence: { path: parsed.path, line: symbol.startLine }, confidence: "high" });
    }
    for (const item of parsed.imports) {
      const isCobolCopy = parsed.language === "cobol" || item.kind === "copy";
      const isQuotedInclude = item.kind === "quoted-include";
      const resolvedPath = isCobolCopy
        ? resolveCopybook(parsed.path, item.specifier, paths)
        : isQuotedInclude
          ? resolveQuotedInclude(parsed.path, item.specifier, paths)
          : resolveRelativeImport(parsed.path, item.specifier, paths);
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
            detail: unresolvedRelative || unresolvedCopybook || unresolvedQuoteInclude
              ? "Import target is absent from the scanned source inventory."
              : "External package, module, or system header was extracted from a source import; installation/linkage was not verified.",
          },
          confidence: unresolvedRelative || unresolvedCopybook || unresolvedQuoteInclude ? "low" : "medium" });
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
    for (const entity of graph.entities) entities.set(entity.id, entity);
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
