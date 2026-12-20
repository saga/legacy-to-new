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
  evidence: { path: string; line?: number };
  confidence: "high" | "medium";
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

export function buildEntityGraph(snapshot: DiscoverySnapshot, ast: AstSnapshot, resolutionFiles: readonly ScannedFile[] = snapshot.files): EntityGraph {
  const entities = new Map<string, KnowledgeEntity>();
  const relations = new Map<string, KnowledgeRelation>();
  const aliasIndex: Record<string, string[]> = {};
  const paths = new Set(resolutionFiles.map((file) => file.path));
  const fileIds = new Map<string, string>(), symbolIds = new Map<string, string>();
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
      const key = parsed.path + "#" + symbol.qualifiedName;
      const id = stableId("symbol", key);
      symbolIds.set(key, id);
      addEntity({ id, type: "symbol", name: symbol.qualifiedName,
        aliases: symbol.name === symbol.qualifiedName ? [] : [symbol.name],
        description: symbol.kind + " declared in " + parsed.path,
        source: { path: parsed.path, startLine: symbol.startLine, endLine: symbol.endLine, parser: parsed.parser },
        provenance: { method: "ast", confidence: "high" } });
      addRelation({ id: stableId("rel", sourceId + ":contains:" + id), source: sourceId, target: id,
        type: "contains", evidence: { path: parsed.path, line: symbol.startLine }, confidence: "high" });
    }
    for (const item of parsed.imports) {
      const resolvedPath = parsed.language === "cobol"
        ? resolveCopybook(parsed.path, item.specifier, paths)
        : resolveRelativeImport(parsed.path, item.specifier, paths);
      if (resolvedPath) {
        const targetId = ensureFileEntity(resolvedPath);
        if (targetId) addRelation({ id: stableId("rel", sourceId + ":imports:" + targetId + ":" + item.line),
          source: sourceId, target: targetId, type: "imports",
          evidence: { path: parsed.path, line: item.line }, confidence: "high" });
      } else {
        const unresolvedRelative = item.specifier.startsWith(".");
        const unresolvedCopybook = parsed.language === "cobol";
        const type = unresolvedRelative || unresolvedCopybook ? "external_reference" : "package";
        const targetId = stableId(type, item.specifier);
        if (!entities.has(targetId)) addEntity({ id: targetId, type, name: item.specifier,
          aliases: packageName(item.specifier) === item.specifier ? [] : [packageName(item.specifier)],
          description: unresolvedCopybook ? "COBOL COPY target is not present in the scanned Copybook inventory."
            : unresolvedRelative ? "Unresolved relative import; requires resolution."
              : "External dependency referenced by source import.",
          provenance: { method: "import-resolution", confidence: unresolvedRelative ? "medium" : "high" } });
        addRelation({ id: stableId("rel", sourceId + ":depends_on:" + targetId + ":" + item.line),
          source: sourceId, target: targetId, type: "depends_on",
          evidence: { path: parsed.path, line: item.line }, confidence: unresolvedRelative || unresolvedCopybook ? "medium" : "high" });
      }
    }
    for (const call of parsed.calls) {
      const sourceKey = call.owner ? parsed.path + "#" + call.owner : undefined;
      const fromId = (sourceKey ? symbolIds.get(sourceKey) : undefined) ?? sourceId;
      const targetId = stableId("external_reference", call.callee.trim().toUpperCase());
      if (!entities.has(targetId)) addEntity({ id: targetId, type: "external_reference", name: call.callee, aliases: [],
        description: "Syntactic call target; semantic resolution has not been performed.",
        provenance: { method: "ast", confidence: "medium" } });
      addRelation({ id: stableId("rel", fromId + ":calls:" + targetId + ":" + call.line),
        source: fromId, target: targetId, type: "calls",
        evidence: { path: parsed.path, line: call.line }, confidence: "medium" });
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
  const entityList = [...entities.values()].sort((a, b) => a.id.localeCompare(b.id));
  const relationList = [...relations.values()].sort((a, b) => a.id.localeCompare(b.id));
  return { schemaVersion: 1, generatedAt: new Date().toISOString(), generator: "deterministic-ast-entity-graph",
    entities: entityList, relations: relationList,
    aliasIndex: Object.fromEntries(Object.entries(aliasIndex).sort(([a], [b]) => a.localeCompare(b))),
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
  const entityList = [...entities.values()].sort((a, b) => a.id.localeCompare(b.id));
  const relationList = [...relations.values()].sort((a, b) => a.id.localeCompare(b.id));
  const aliasIndex: Record<string, string[]> = {};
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
