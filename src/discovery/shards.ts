import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { isAstSourceFile, analyzeRepositoryAst, summarizeUnparsedSourceFiles, type AstCoverage, type AstSnapshot } from "./ast.js";
import { buildEntityGraph, mergeEntityGraphs, type EntityGraph } from "./entity-graph.js";
import { buildCodeEvidenceGraph } from "./evidence-graph.js";
import { buildCoverageLedger, type CoverageLedger } from "./coverage-ledger.js";
import { writeSemanticAnalysisQueue } from "./semantic-queue.js";
import type { DiscoverySnapshot, ScannedFile } from "./scanner.js";
import { readWorkspaceFile, removeArtifact, removeWorkspaceDirectory, writeWorkspaceFile } from "../storage/artifacts.js";
import type { RunLogger } from "../observability/run-logger.js";

// 指纹必须由实际加载的 WASM 语法内容派生；硬编码版本号会导致语法升级后继续复用旧 AST 缓存。
const COBOL_WASM_FILE = resolve(import.meta.dirname, "../../src/parsers/cobol/tree-sitter-cobol.wasm");
const CPP_WASM_FILE = resolve(import.meta.dirname, "../../src/parsers/cpp/tree-sitter-cpp.wasm");
// AST extractor version and graph builder version are separate: graph-only changes must not reparse source.
const PARSER_FINGERPRINT_BASE = "tree-sitter-wasm@2.0.5+web-tree-sitter@0.27.3:ast-extractor-v9-language-adapter-module-contract";
const ENTITY_GRAPH_FINGERPRINT_BASE = "entity-graph-v9:generic-export-policy:star-reexport:namespace-member-path:submodule-imports:declaration-vs-export-resolution:reexport-chain:overload-safe-symbol-identities";

async function computeParserFingerprint(): Promise<string> {
  const hash = createHash("sha256");
  hash.update(PARSER_FINGERPRINT_BASE);
  for (const file of [COBOL_WASM_FILE, CPP_WASM_FILE]) {
    const bytes = await readFile(file).catch(() => undefined);
    hash.update("\0" + (bytes ? sha256(bytes) : "missing"));
  }
  return hash.digest("hex");
}
function computeEntityGraphFingerprint(): string {
  return sha256(ENTITY_GRAPH_FINGERPRINT_BASE);
}

export interface AnalysisShard {
  id: string;
  moduleRoot: string;
  hashPrefix: string;
  files: ScannedFile[];
  inputHash: string;
  sourceBytes: number;
}
export interface ShardManifest {
  schemaVersion: 1;
  generatedAt: string;
  sourceRoot: string;
  inventoryTruncated: boolean;
  parserFingerprint: string;
  graphFingerprint: string;
  manifestHash: string;
  shardCount: number;
  sourceFileCount: number;
  shards: Array<{
    id: string; moduleRoot: string; hashPrefix: string;
    fileCount: number; inputHash: string; sourceBytes: number;
  }>;
}
export interface ShardCheckpoint {
  schemaVersion: 1;
  shardId: string;
  inputHash: string;
  parserFingerprint: string;
  graphFingerprint: string;
  resolutionFingerprint: string;
  astSha256: string;
  graphSha256: string;
  processedAt: string;
  stats: { analyzedFiles: number; parsedFiles: number; symbols: number; imports: number; calls: number };
}
export interface ShardRunOptions {
  maxFilesPerShard?: number;
  concurrency?: number;
  force?: boolean;
}
export interface ShardRunResult {
  manifest: ShardManifest;
  portfolio: Record<string, unknown>;
  ast: AstSnapshot;
  entities: EntityGraph;
  cacheHits: number;
  rebuiltShards: number;
  coverageLedger: CoverageLedger;
}

function sha256(value: string | Uint8Array): string {
  return createHash("sha256").update(value).digest("hex");
}
function pathModuleRoot(path: string, manifestPaths: readonly string[]): string {
  const directories = manifestPaths.map((item) => dirname(item).replace(/\\/g, "/"))
    .filter((item) => item !== ".")
    .sort((a, b) => b.length - a.length || a.localeCompare(b));
  const manifestRoot = directories.find((directory) =>
    path === directory || path.startsWith(directory + "/"));
  if (manifestRoot) return manifestRoot;
  const firstSegment = path.split("/")[0] ?? "";
  return path.includes("/") ? firstSegment : "_root";
}
function hashPath(path: string): string {
  return sha256(path);
}
function safeShardSegment(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 24) || "root";
}

function partitionModule(
  moduleRoot: string,
  moduleFiles: ScannedFile[],
  maxFiles: number,
): Array<{ id: string; moduleRoot: string; hashPrefix: string; files: ScannedFile[] }> {
  const moduleToken = sha256(moduleRoot).slice(0, 10);
  const output: Array<{ id: string; moduleRoot: string; hashPrefix: string; files: ScannedFile[] }> = [];
  const visit = (files: ScannedFile[], prefix: string, depth: number): void => {
    if (files.length <= maxFiles) {
      const suffix = prefix || "all";
      output.push({
        id: "shard-" + safeShardSegment(moduleRoot) + "-" + moduleToken + "-" + suffix,
        moduleRoot, hashPrefix: prefix, files,
      });
      return;
    }
    if (depth >= 16) throw new Error("Unable to split oversized shard for module " + moduleRoot);
    const buckets = new Map<string, ScannedFile[]>();
    for (const file of files) {
      const key = hashPath(file.path)[depth]!;
      const bucket = buckets.get(key) ?? [];
      bucket.push(file); buckets.set(key, bucket);
    }
    for (const [key, bucket] of [...buckets.entries()].sort(([a], [b]) => a.localeCompare(b))) {
      visit(bucket, prefix + key, depth + 1);
    }
  };
  visit(moduleFiles, "", 0);
  return output;
}

export function planAnalysisShards(
  snapshot: DiscoverySnapshot,
  maxFilesPerShard = 500,
): Array<{ id: string; moduleRoot: string; hashPrefix: string; files: ScannedFile[] }> {
  if (!Number.isInteger(maxFilesPerShard) || maxFilesPerShard < 1 || maxFilesPerShard > 2_000) {
    throw new Error("maxFilesPerShard must be an integer between 1 and 2000");
  }
  const modules = new Map<string, ScannedFile[]>();
  for (const file of snapshot.files.filter(isAstSourceFile)) {
    const root = pathModuleRoot(file.path, snapshot.manifests);
    const list = modules.get(root) ?? [];
    list.push(file); modules.set(root, list);
  }
  const shards: Array<{ id: string; moduleRoot: string; hashPrefix: string; files: ScannedFile[] }> = [];
  for (const [root, files] of [...modules.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    files.sort((a, b) => a.path.localeCompare(b.path));
    shards.push(...partitionModule(root, files, maxFilesPerShard));
  }
  return shards.sort((a, b) => a.id.localeCompare(b.id));
}

async function hashShardInput(rootPath: string, files: readonly ScannedFile[]): Promise<{ hash: string; bytes: number }> {
  const root = resolve(rootPath);
  const hash = createHash("sha256");
  let bytesRead = 0;
  for (const file of files) {
    const absolute = resolve(root, file.path);
    const relativePath = relative(root, absolute);
    if (isAbsolute(relativePath) || relativePath === ".." || relativePath.startsWith(".." + sep)) {
      throw new Error("Shard source path escaped repository root: " + file.path);
    }
    const source = await readFile(absolute);
    if (source.byteLength !== file.sizeBytes) {
      throw new Error("Source changed after inventory; rerun shard discovery: " + file.path);
    }
    hash.update(file.path + "\0");
    hash.update(source);
    hash.update("\0");
    bytesRead += source.byteLength;
  }
  return { hash: hash.digest("hex"), bytes: bytesRead };
}

async function loadCachedShard(
  root: string, shard: AnalysisShard, force: boolean, parserFingerprint: string,
): Promise<{ ast: AstSnapshot; graph: EntityGraph; checkpoint: ShardCheckpoint } | undefined> {
  if (force) return undefined;
  const base = "shards/" + shard.id + "/";
  const checkpointText = await readWorkspaceFile(root, base + "checkpoint.json");
  const astText = await readWorkspaceFile(root, base + "ast.json");
  const graphText = await readWorkspaceFile(root, base + "entities.json");
  if (!checkpointText || !astText || !graphText) return undefined;
  try {
    const checkpoint = JSON.parse(checkpointText) as ShardCheckpoint;
    if (checkpoint.schemaVersion !== 1 || checkpoint.shardId !== shard.id ||
        checkpoint.inputHash !== shard.inputHash || checkpoint.parserFingerprint !== parserFingerprint ||
        sha256(astText) !== checkpoint.astSha256 || sha256(graphText) !== checkpoint.graphSha256) return undefined;
    const ast = JSON.parse(astText) as AstSnapshot;
    const graph = JSON.parse(graphText) as EntityGraph;
    const allowedPaths = new Set(shard.files.map((file) => file.path));
    const astPaths = Array.isArray(ast.files) ? ast.files.map((file) => file.path) : [];
    const uniqueAstPaths = new Set(astPaths);
    const expectedAstFiles = ast.coverage
      ? Math.max(0, ast.coverage.supportedSourceFiles - ast.coverage.truncatedFiles)
      : -1;
    const entityIds = new Set(Array.isArray(graph.entities) ? graph.entities.map((entity) => entity.id) : []);
    const relationsValid = Array.isArray(graph.relations) && graph.relations.every((relation) =>
      entityIds.has(relation.source) && entityIds.has(relation.target));
    if (ast.generator !== "tree-sitter-wasm" || !Array.isArray(ast.files) || !ast.coverage ||
        ast.files.some((file) => !allowedPaths.has(file.path)) ||
        uniqueAstPaths.size !== ast.files.length ||
        ast.analyzedFiles !== ast.files.length || ast.files.length !== expectedAstFiles ||
        ast.coverage.analyzedFiles !== ast.files.length ||
        checkpoint.stats.analyzedFiles !== ast.analyzedFiles ||
        !Array.isArray(graph.entities) || !Array.isArray(graph.relations) || !relationsValid ||
        !graph.stats || typeof graph.stats.entities !== "number" ||
        graph.stats.entities !== graph.entities.length || graph.stats.relations !== graph.relations.length) {
      return undefined;
    }
    return { ast, graph, checkpoint };
  } catch {
    return undefined;
  }
}


/**
 * 从经过校验的分片缓存重建内存 EntityGraph。
 * 返回 undefined 表示工作区没有分片 manifest；调用方应从合并 AST 重建。
 */
export async function loadShardedEntityGraph(
  rootPath: string,
  snapshot: DiscoverySnapshot,
): Promise<EntityGraph | undefined> {
  const root = resolve(rootPath);
  const manifestText = await readWorkspaceFile(root, "shards/manifest.json");
  if (!manifestText) return undefined;

  let manifest: ShardManifest;
  try {
    manifest = JSON.parse(manifestText) as ShardManifest;
  } catch {
    throw new Error("分片 manifest 无法解析；请重新运行 shard 生成缓存。");
  }
  if (manifest.schemaVersion !== 1 || manifest.sourceRoot !== root ||
      manifest.inventoryTruncated !== snapshot.truncated ||
      !Array.isArray(manifest.shards) || manifest.shardCount !== manifest.shards.length) {
    throw new Error("分片 manifest 与当前工作区清点不一致；请重新运行 shard。");
  }

  const manifestBase = {
    schemaVersion: manifest.schemaVersion,
    sourceRoot: manifest.sourceRoot,
    inventoryTruncated: manifest.inventoryTruncated,
    parserFingerprint: manifest.parserFingerprint,
    graphFingerprint: manifest.graphFingerprint,
    sourceFileCount: manifest.sourceFileCount,
    shards: manifest.shards.map((shard) => ({
      id: shard.id, moduleRoot: shard.moduleRoot, hashPrefix: shard.hashPrefix,
      fileCount: shard.fileCount, inputHash: shard.inputHash, sourceBytes: shard.sourceBytes,
    })),
  };
  if (sha256(JSON.stringify(manifestBase)) !== manifest.manifestHash) {
    throw new Error("分片 manifest 指纹校验失败；请重新运行 shard。");
  }

  const sourceFiles = snapshot.files.filter(isAstSourceFile);
  if (manifest.sourceFileCount !== sourceFiles.length) {
    throw new Error("分片 manifest 的源码数量与当前清点不一致；请重新运行 shard。");
  }
  const parserFingerprint = await computeParserFingerprint();
  const graphFingerprint = computeEntityGraphFingerprint();
  if (manifest.parserFingerprint !== parserFingerprint || manifest.graphFingerprint !== graphFingerprint) {
    throw new Error("分片缓存的解析器或图构建版本已过期；请重新运行 shard。");
  }
  const resolutionFingerprint = sha256(snapshot.files.map((file) => file.path).sort().join("\0"));
  const seenPaths = new Set<string>();
  const planned: AnalysisShard[] = [];

  for (const item of manifest.shards) {
    if (!/^shard-[a-z0-9-]+-[a-f0-9]{10}-(?:all|[a-f0-9]{1,16})$/.test(item.id) ||
        typeof item.moduleRoot !== "string" || typeof item.hashPrefix !== "string" ||
        !Number.isInteger(item.fileCount) || item.fileCount < 1) {
      throw new Error("分片 manifest 含有无效分片记录；请重新运行 shard。");
    }
    const files = sourceFiles.filter((file) =>
      pathModuleRoot(file.path, snapshot.manifests) === item.moduleRoot &&
      hashPath(file.path).startsWith(item.hashPrefix));
    if (files.length !== item.fileCount) {
      throw new Error("分片 " + item.id + " 的文件清单已变化；请重新运行 shard。");
    }
    for (const file of files) {
      if (seenPaths.has(file.path)) throw new Error("分片文件重复：" + file.path);
      seenPaths.add(file.path);
    }
    const input = await hashShardInput(root, files);
    if (input.hash !== item.inputHash || input.bytes !== item.sourceBytes) {
      throw new Error("分片 " + item.id + " 的源码输入已变化；请重新运行 shard。");
    }
    planned.push({
      id: item.id, moduleRoot: item.moduleRoot, hashPrefix: item.hashPrefix,
      files, inputHash: item.inputHash, sourceBytes: item.sourceBytes,
    });
  }
  if (seenPaths.size !== sourceFiles.length) {
    throw new Error("分片缓存没有覆盖全部 AST 源码文件；请重新运行 shard。");
  }

  const cached = await Promise.all(planned.map((shard) =>
    loadCachedShard(root, shard, false, parserFingerprint)));
  const graphs: EntityGraph[] = [];
  for (let index = 0; index < planned.length; index++) {
    const shard = planned[index]!;
    const item = cached[index];
    if (!item || item.checkpoint.graphFingerprint !== graphFingerprint ||
        item.checkpoint.resolutionFingerprint !== resolutionFingerprint) {
      throw new Error("分片 " + shard.id + " 的 AST / EntityGraph 缓存校验失败；请重新运行 shard。");
    }
    graphs.push(item.graph);
  }
  return mergeEntityGraphs(graphs, snapshot);
}

export async function runWithConcurrency<T>(
  items: readonly T[], concurrency: number, worker: (item: T, index: number) => Promise<void>,
): Promise<void> {
  let next = 0;
  let failed = false;
  let failure: unknown;
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (!failed) {
      const index = next++;
      if (index >= items.length) return;
      try {
        await worker(items[index]!, index);
      } catch (error) {
        if (!failed) {
          failed = true;
          failure = error;
        }
        return;
      }
    }
  });
  // Wait for in-flight work to settle before propagating the first error.
  await Promise.all(workers);
  if (failed) throw failure;
}

function mergeAstSnapshots(shards: readonly AstSnapshot[], sourceFileCount: number, snapshot: DiscoverySnapshot): AstSnapshot {
  const files = shards.flatMap((item) => item.files).sort((a, b) => a.path.localeCompare(b.path));
  const parserCounts: Record<string, number> = {};
  const unsupported = new Set<string>();
  for (const shard of shards) {
    for (const [name, count] of Object.entries(shard.parserCounts)) {
      parserCounts[name] = (parserCounts[name] ?? 0) + count;
    }
    for (const extension of shard.unsupportedExtensions) unsupported.add(extension);
  }
  const unparsed = summarizeUnparsedSourceFiles(snapshot);
  const unsupportedByExtension: Record<string, number> = { ...unparsed.byExtension };
  for (const item of shards) {
    for (const [extension, count] of Object.entries(item.coverage?.unsupportedByExtension ?? {})) {
      unsupportedByExtension[extension] = (unsupportedByExtension[extension] ?? 0) + count;
    }
  }
  const syntaxErrorFiles = files.filter((file) => file.status === "syntax_error").length;
  const parserErrorFiles = files.filter((file) => file.status === "parser_error").length;
  const unsupportedFiles = Object.values(unsupportedByExtension).reduce((sum, count) => sum + count, 0);
  const discoveredSourceFiles = sourceFileCount + unparsed.files;
  const coverage: AstCoverage = {
    status: !snapshot.truncated && unsupportedFiles === 0 && syntaxErrorFiles === 0 && parserErrorFiles === 0
      ? "complete" : "partial",
    discoveredSourceFiles, supportedSourceFiles: sourceFileCount,
    analyzedFiles: files.length, parsedFiles: files.filter((file) => file.status === "parsed").length,
    unsupportedFiles, unsupportedByExtension, syntaxErrorFiles, parserErrorFiles, truncatedFiles: 0,
  };
  return {
    schemaVersion: 1, generatedAt: new Date().toISOString(), generator: "tree-sitter-wasm",
    candidateFiles: sourceFileCount, analyzedFiles: files.length,
    parsedFiles: files.filter((file) => file.status === "parsed").length,
    truncated: snapshot.truncated || shards.some((item) => item.truncated),
    parserCounts, unsupportedExtensions: [...new Set([...unsupported, ...Object.keys(unparsed.byExtension)])].sort(),
    coverage, files,
  };
}

export async function runShardedAnalysis(
  rootPath: string,
  snapshot: DiscoverySnapshot,
  options: ShardRunOptions = {},
  logger?: RunLogger,
): Promise<ShardRunResult> {
  const maxFilesPerShard = options.maxFilesPerShard ?? 500;
  const concurrency = options.concurrency ?? 4;
  if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 8) {
    throw new Error("Shard concurrency must be an integer between 1 and 8");
  }
  const root = resolve(rootPath);
  const parserFingerprint = await computeParserFingerprint();
  const graphFingerprint = computeEntityGraphFingerprint();
  const resolutionFingerprint = sha256(snapshot.files.map((file) => file.path).sort().join("\0"));
  const planned = planAnalysisShards(snapshot, maxFilesPerShard);
  const previousManifestText = await readWorkspaceFile(root, "shards/manifest.json");
  let previousShardIds: string[] = [];
  if (previousManifestText) {
    try {
      const previous = JSON.parse(previousManifestText) as ShardManifest;
      previousShardIds = previous.shards.map((item) => item.id);
    } catch { previousShardIds = []; }
  }

  const shards: AnalysisShard[] = [];
  for (const item of planned) {
    const input = await hashShardInput(root, item.files);
    shards.push({ ...item, inputHash: input.hash, sourceBytes: input.bytes });
  }

  const shardAst = new Map<string, AstSnapshot>();
  const shardGraphs = new Map<string, EntityGraph>();
  let cacheHits = 0;
  let rebuiltShards = 0;
  let graphRefreshes = 0;
  await logger?.emit("shard.run.started", {
    shardCount: shards.length, sourceFileCount: shards.reduce((sum, item) => sum + item.files.length, 0),
    maxFilesPerShard, concurrency, force: Boolean(options.force),
    inventoryTruncated: snapshot.truncated,
  });

  await runWithConcurrency(shards, concurrency, async (shard) => {
    const base = "shards/" + shard.id + "/";
    await logger?.emit("shard.started", {
      shardId: shard.id, moduleRoot: shard.moduleRoot, fileCount: shard.files.length,
      inputHash: shard.inputHash, sourceBytes: shard.sourceBytes,
    });
    const cached = await loadCachedShard(root, shard, Boolean(options.force), parserFingerprint);
    if (cached) {
      shardAst.set(shard.id, cached.ast);
      cacheHits += 1;
      let graph = cached.graph;
      const graphRefreshed = cached.checkpoint.resolutionFingerprint !== resolutionFingerprint ||
        cached.checkpoint.graphFingerprint !== graphFingerprint;
      if (graphRefreshed) {
        // Inventory changes can alter cross-file resolution without changing this shard's source.
        // Reuse its AST and refresh only the deterministic entity graph.
        const subSnapshot: DiscoverySnapshot = {
          ...snapshot,
          totalFiles: shard.files.length,
          truncated: false,
          languageCounts: {},
          manifests: snapshot.manifests.filter((path) =>
            shard.files.some((file) => path === file.path || path.startsWith(shard.moduleRoot + "/"))),
          entryPoints: shard.files.filter((file) => snapshot.entryPoints.includes(file.path)).map((file) => file.path),
          files: shard.files,
        };
        graph = buildEntityGraph(subSnapshot, cached.ast, snapshot.files);
        const graphText = JSON.stringify(graph, null, 2) + "\n";
        const checkpoint: ShardCheckpoint = {
          ...cached.checkpoint,
          graphFingerprint,
          resolutionFingerprint,
          graphSha256: sha256(graphText),
          processedAt: new Date().toISOString(),
        };
        await writeWorkspaceFile(root, base + "entities.json", graphText);
        await writeWorkspaceFile(root, base + "checkpoint.json", JSON.stringify(checkpoint, null, 2) + "\n");
        graphRefreshes += 1;
      }
      shardGraphs.set(shard.id, graph);
      await logger?.emit(graphRefreshed ? "shard.graph_refreshed" : "shard.cache_hit", {
        shardId: shard.id, inputHash: shard.inputHash,
        astSha256: cached.checkpoint.astSha256, graphSha256: sha256(JSON.stringify(graph, null, 2) + "\n"),
        resolutionFingerprintChanged: graphRefreshed,
      });
      return;
    }

    const subSnapshot: DiscoverySnapshot = {
      ...snapshot,
      totalFiles: shard.files.length,
      truncated: false,
      languageCounts: {},
      manifests: snapshot.manifests.filter((path) =>
        shard.files.some((file) => path === file.path || path.startsWith(shard.moduleRoot + "/"))),
      entryPoints: shard.files.filter((file) => snapshot.entryPoints.includes(file.path)).map((file) => file.path),
      files: shard.files,
    };
    const ast = await analyzeRepositoryAst(root, subSnapshot);
    const postParseInput = await hashShardInput(root, shard.files);
    if (postParseInput.hash !== shard.inputHash) {
      throw new Error("Source changed while parsing shard " + shard.id + "; discard this run and repeat shard discovery.");
    }
    const graph = buildEntityGraph(subSnapshot, ast, snapshot.files);
    const astText = JSON.stringify(ast, null, 2) + "\n";
    const graphText = JSON.stringify(graph, null, 2) + "\n";
    const checkpoint: ShardCheckpoint = {
      schemaVersion: 1, shardId: shard.id, inputHash: shard.inputHash,
      parserFingerprint, graphFingerprint, resolutionFingerprint,
      astSha256: sha256(astText), graphSha256: sha256(graphText),
      processedAt: new Date().toISOString(),
      stats: {
        analyzedFiles: ast.analyzedFiles, parsedFiles: ast.parsedFiles,
        symbols: ast.files.reduce((sum, file) => sum + file.symbols.length, 0),
        imports: ast.files.reduce((sum, file) => sum + file.imports.length, 0),
        calls: ast.files.reduce((sum, file) => sum + file.calls.length, 0),
      },
    };
    await writeWorkspaceFile(root, base + "ast.json", astText);
    await writeWorkspaceFile(root, base + "entities.json", graphText);
    await writeWorkspaceFile(root, base + "checkpoint.json", JSON.stringify(checkpoint, null, 2) + "\n");
    shardAst.set(shard.id, ast);
    shardGraphs.set(shard.id, graph);
    rebuiltShards += 1;
    await logger?.emit("shard.completed", {
      shardId: shard.id, inputHash: shard.inputHash,
      astSha256: checkpoint.astSha256, graphSha256: checkpoint.graphSha256,
      stats: checkpoint.stats,
    });
  });

  // 清理本轮分片计划中已不存在的旧目录，防止工作区持续积累陈旧缓存。
  const activeShardIds = new Set(shards.map((shard) => shard.id));
  const orphanedShardIds = [...new Set(previousShardIds)]
    .filter((id) => !activeShardIds.has(id) && /^[a-z0-9-]+$/i.test(id));
  for (const id of orphanedShardIds) {
    await removeWorkspaceDirectory(root, "shards/" + id);
  }

  const mergedAst = mergeAstSnapshots([...shardAst.values()], shards.reduce((sum, item) => sum + item.files.length, 0), snapshot);
  const entities = mergeEntityGraphs([...shardGraphs.values()], snapshot);
  const manifestBase = {
    schemaVersion: 1 as const,
    sourceRoot: root,
    inventoryTruncated: snapshot.truncated,
    parserFingerprint, graphFingerprint,
    sourceFileCount: shards.reduce((sum, item) => sum + item.files.length, 0),
    shards: shards.map((item) => ({
      id: item.id, moduleRoot: item.moduleRoot, hashPrefix: item.hashPrefix,
      fileCount: item.files.length, inputHash: item.inputHash, sourceBytes: item.sourceBytes,
    })),
  };
  const manifestHash = sha256(JSON.stringify(manifestBase));
  const manifest: ShardManifest = {
    ...manifestBase, generatedAt: new Date().toISOString(),
    manifestHash, shardCount: shards.length,
  };
  const shardForPath = new Map<string, string>();
  for (const item of shards) for (const file of item.files) shardForPath.set(file.path, item.id);
  const filePathById = new Map(entities.entities
    .filter((entity) => entity.type === "file" && entity.source?.path)
    .map((entity) => [entity.id, entity.source!.path]));
  const crossEdges = new Map<string, { from: string; to: string; count: number; examples: string[] }>();
  for (const relation of entities.relations) {
    if (relation.type !== "imports") continue;
    const fromPath = filePathById.get(relation.source);
    const toPath = filePathById.get(relation.target);
    if (!fromPath || !toPath) continue;
    const from = shardForPath.get(fromPath), to = shardForPath.get(toPath);
    if (!from || !to || from === to) continue;
    const key = from + "->" + to;
    const item = crossEdges.get(key) ?? { from, to, count: 0, examples: [] };
    item.count += 1;
    if (item.examples.length < 10) item.examples.push(fromPath + ":" + (relation.evidence.line ?? 0) + " -> " + toPath);
    crossEdges.set(key, item);
  }
  const dependencies = [...crossEdges.values()].sort((a, b) =>
    a.from.localeCompare(b.from) || a.to.localeCompare(b.to));
  const portfolio = {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    manifestHash,
    coverage: {
      inventoryFiles: snapshot.totalFiles, inventoryTruncated: snapshot.truncated,
      discoveryLanguages: snapshot.languageCounts,
      sourceFiles: manifest.sourceFileCount, shards: manifest.shardCount,
      analyzedFiles: mergedAst.analyzedFiles, parsedFiles: mergedAst.parsedFiles,
      parserFailures: mergedAst.files.filter((file) => file.status !== "parsed").length,
      unsupportedExtensions: mergedAst.unsupportedExtensions,
      unparsedSourceFiles: summarizeUnparsedSourceFiles(snapshot),
    },
    execution: { cacheHits, rebuiltShards, graphRefreshes, totalShards: shards.length },
    graph: entities.stats,
    crossShardDependencies: dependencies,
    orphanedShardIds: [], removedOrphanedShardIds: orphanedShardIds,
  };
  await writeWorkspaceFile(root, "shards/manifest.json", JSON.stringify(manifest, null, 2) + "\n");
  await writeWorkspaceFile(root, "shards/portfolio.json", JSON.stringify(portfolio, null, 2) + "\n");
  // 保持 assess / plan 命令兼容；详细证据仍按分片保存在磁盘上。
  await writeWorkspaceFile(root, "ast.json", JSON.stringify(mergedAst, null, 2) + "\n");
  const codeEvidenceGraph = buildCodeEvidenceGraph(entities);
  await writeWorkspaceFile(root, "code-evidence-graph.json", JSON.stringify(codeEvidenceGraph, null, 2) + "\n");
  const semanticQueue = await writeSemanticAnalysisQueue(root, codeEvidenceGraph);
  const coverageLedger = buildCoverageLedger(snapshot, mergedAst, codeEvidenceGraph);
  await writeWorkspaceFile(root, "coverage-ledger.json", JSON.stringify(coverageLedger, null, 2) + "\n");
  // 根目录只保留统一关系图；EntityGraph 仅留在 shards/<id>/entities.json 缓存中。
  await removeArtifact(root, "entities.json");
  await logger?.emit("shard.run.completed", {
    manifestHash, cacheHits, rebuiltShards, shardCount: shards.length,
    crossShardDependencyCount: dependencies.length, graphRefreshes,
    coverage: portfolio.coverage, graph: entities.stats, semanticQueue: semanticQueue.coverage,
  });
  return { manifest, portfolio, ast: mergedAst, entities, cacheHits, rebuiltShards, coverageLedger };
}
