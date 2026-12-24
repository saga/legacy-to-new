import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { scanRepository } from "../src/discovery/scanner.js";
import { loadShardedEntityGraph, runShardedAnalysis, runWithConcurrency } from "../src/discovery/shards.js";

test("主机仓库无 AST 分片时仍记录未解析源码覆盖信息", async () => {
  const root = await mkdtemp(join(tmpdir(), "legacy-mainframe-shards-"));
  try {
    await mkdir(join(root, "app", "cbl"), { recursive: true });
    await mkdir(join(root, "app", "jcl"), { recursive: true });
    await writeFile(join(root, "app", "cbl", "MAIN.cbl"),
      "       IDENTIFICATION DIVISION.\n       PROGRAM-ID. MAIN.\n");
    await writeFile(join(root, "app", "jcl", "MAIN.jcl"),
      "//MAINJOB JOB (ACCT)\n//STEP EXEC PGM=MAIN\n");
    await writeFile(join(root, "app", "schema.ddl"), "CREATE TABLE T (ID INT);\n");

    const snapshot = await scanRepository(root);
    const result = await runShardedAnalysis(root, snapshot, { maxFilesPerShard: 10, concurrency: 1 });
    assert.equal(existsSync(join(root, ".legacy-modernization", "entities.json")), false);
    assert.ok(existsSync(join(root, ".legacy-modernization", "code-evidence-graph.json")));
    const hasCobolGrammar = existsSync(join(process.cwd(), "src/parsers/cobol/tree-sitter-cobol.wasm"));
    const coverage = result.portfolio.coverage as {
      inventoryFiles: number;
      unparsedSourceFiles: { files: number; byExtension: Record<string, number> };
    };
    assert.equal(result.ast.coverage?.status, "partial");
    assert.equal(result.ast.coverage?.discoveredSourceFiles, 3);
    assert.equal(coverage.inventoryFiles, 3);
    assert.equal(result.entities.entities.filter((entity) => entity.type === "file").length, 3);
    if (hasCobolGrammar) {
      assert.equal(result.manifest.shardCount, 1);
      assert.equal(result.ast.analyzedFiles, 1);
      assert.equal(result.ast.coverage?.unsupportedFiles, 2);
      assert.deepEqual(result.ast.unsupportedExtensions, [".ddl", ".jcl"]);
      assert.equal(coverage.unparsedSourceFiles.files, 2);
      assert.deepEqual(coverage.unparsedSourceFiles.byExtension, { ".ddl": 1, ".jcl": 1 });
    } else {
      assert.equal(result.manifest.shardCount, 0);
      assert.equal(result.ast.analyzedFiles, 0);
      assert.equal(result.ast.coverage?.unsupportedFiles, 3);
      assert.deepEqual(result.ast.unsupportedExtensions, [".cbl", ".ddl", ".jcl"]);
      assert.equal(coverage.unparsedSourceFiles.files, 3);
      assert.deepEqual(coverage.unparsedSourceFiles.byExtension, { ".cbl": 1, ".ddl": 1, ".jcl": 1 });
    }
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("shard analysis checkpoints each module and incrementally rebuilds only changed inputs", async () => {
  const root = await mkdtemp(join(tmpdir(), "legacy-shards-"));
  try {
    await mkdir(join(root, "src"), { recursive: true });
    await mkdir(join(root, "lib"), { recursive: true });
    await writeFile(join(root, "src", "main.ts"), [
      'import { normalize } from "../lib/normalize";',
      "export function start(value: string) { return normalize(value); }",
      "",
    ].join("\n"));
    await writeFile(join(root, "lib", "normalize.ts"), [
      "export function normalize(value: string) { return value.trim(); }",
      "",
    ].join("\n"));
    await writeFile(join(root, "README.md"), "# Legacy app\n");

    const firstSnapshot = await scanRepository(root, 1_000, 24);
    const first = await runShardedAnalysis(root, firstSnapshot, { maxFilesPerShard: 1, concurrency: 2 });
    assert.equal(first.manifest.shardCount, 2);
    assert.equal(first.cacheHits, 0);
    assert.equal(first.rebuiltShards, 2);
    assert.equal(first.ast.parsedFiles, 2);
    assert.ok((first.portfolio.crossShardDependencies as unknown[]).length > 0);
    assert.equal(existsSync(join(root, ".legacy-modernization", "entities.json")), false);
    assert.ok(existsSync(join(root, ".legacy-modernization", "code-evidence-graph.json")));
    for (const shard of first.manifest.shards) {
      assert.ok(existsSync(join(root, ".legacy-modernization", "shards", shard.id, "entities.json")));
    }
    const reloaded = await loadShardedEntityGraph(root, firstSnapshot);
    assert.ok(reloaded);
    assert.equal(reloaded.stats.relations, first.entities.stats.relations);

    const second = await runShardedAnalysis(root, firstSnapshot, { maxFilesPerShard: 1, concurrency: 2 });
    assert.equal(second.cacheHits, 2);
    assert.equal(second.rebuiltShards, 0);

    await writeFile(join(root, "lib", "normalize.ts"),
      "export function normalize(value: string) { return value.trim().toLowerCase(); }\n");
    const changedSnapshot = await scanRepository(root, 1_000, 24);
    const changed = await runShardedAnalysis(root, changedSnapshot, { maxFilesPerShard: 1, concurrency: 2 });
    assert.equal(changed.cacheHits, 1);
    assert.equal(changed.rebuiltShards, 1);
    assert.ok(changed.ast.files.some((file) => file.path === "lib/normalize.ts"));
    assert.ok(changed.entities.relations.some((relation) => relation.type === "imports"));
  } finally { await rm(root, { recursive: true, force: true }); }
});


test("损坏的分片缓存会重建，移除源码后的孤立分片目录会清理", async () => {
  const root = await mkdtemp(join(tmpdir(), "legacy-shards-integrity-"));
  try {
    await mkdir(join(root, "src"), { recursive: true });
    await mkdir(join(root, "lib"), { recursive: true });
    await writeFile(join(root, "src", "main.ts"), 'import { work } from "../lib/work";\\nexport const run = () => work();\\n');
    await writeFile(join(root, "lib", "work.ts"), "export function work() { return 1; }\\n");
    const snapshot = await scanRepository(root, 1_000, 24);
    const first = await runShardedAnalysis(root, snapshot, { maxFilesPerShard: 1, concurrency: 1 });
    assert.equal(first.manifest.shardCount, 2);

    const cachedShard = first.manifest.shards[0]!;
    const cachePath = join(root, ".legacy-modernization", "shards", cachedShard.id, "ast.json");
    await writeFile(cachePath, "{}\\n");
    await assert.rejects(loadShardedEntityGraph(root, snapshot), /缓存校验失败/);
    const rebuilt = await runShardedAnalysis(root, snapshot, { maxFilesPerShard: 1, concurrency: 1 });
    assert.equal(rebuilt.cacheHits, 1);
    assert.equal(rebuilt.rebuiltShards, 1);

    const removedShardId = first.manifest.shards.find((shard) => shard.moduleRoot === "lib")?.id;
    assert.ok(removedShardId);
    await rm(join(root, "lib", "work.ts"));
    const changedSnapshot = await scanRepository(root, 1_000, 24);
    const changed = await runShardedAnalysis(root, changedSnapshot, { maxFilesPerShard: 1, concurrency: 1 });
    assert.equal(changed.manifest.shardCount, 1);
    assert.equal(changed.entities.relations.some((relation) => relation.type === "imports"), false);
    assert.equal(existsSync(join(root, ".legacy-modernization", "shards", removedShardId)), false);
    assert.deepEqual(changed.portfolio.removedOrphanedShardIds, [removedShardId]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});


test("分片并发失败后停止领取新任务，并等待已启动 worker 收敛", async () => {
  let inFlightFinished = false;
  let thirdStarted = false;
  await assert.rejects(
    runWithConcurrency([1, 2, 3], 2, async (value) => {
      if (value === 1) throw new Error("expected shard failure");
      if (value === 2) {
        await new Promise((resolve) => setTimeout(resolve, 30));
        inFlightFinished = true;
      }
      if (value === 3) thirdStarted = true;
    }),
    /expected shard failure/,
  );
  assert.equal(inFlightFinished, true);
  assert.equal(thirdStarted, false);
});


test("cached shard entity graphs merge cross-shard imports without rebuilding unchanged shards", async () => {
  const root = await mkdtemp(join(tmpdir(), "legacy-shard-graph-merge-"));
  try {
    await mkdir(join(root, "src"), { recursive: true });
    await mkdir(join(root, "lib"), { recursive: true });
    await writeFile(join(root, "src", "main.ts"),
      'import { normalize } from "../lib/normalize";\nexport function start(value: string) { return normalize(value); }\n');
    await writeFile(join(root, "lib", "normalize.ts"),
      "export function normalize(value: string) { return value.trim(); }\n");
    const snapshot = await scanRepository(root, 1_000, 24);
    const first = await runShardedAnalysis(root, snapshot, { maxFilesPerShard: 1, concurrency: 2 });
    const second = await runShardedAnalysis(root, snapshot, { maxFilesPerShard: 1, concurrency: 2 });
    assert.equal(second.cacheHits, 2);
    assert.equal(second.rebuiltShards, 0);
    const source = second.entities.entities.find((entity) => entity.name === "src/main.ts");
    const target = second.entities.entities.find((entity) => entity.name === "lib/normalize.ts");
    assert.ok(source && target);
    assert.ok(second.entities.relations.some((relation) =>
      relation.type === "imports" && relation.source === source.id && relation.target === target.id));
    assert.equal(second.entities.stats.files, 2);
    assert.equal(first.entities.stats.entities, second.entities.stats.entities);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("新增跨分片目标时复用未变化 AST 并刷新此前未解析的 import", async () => {
  const root = await mkdtemp(join(tmpdir(), "legacy-shard-resolution-refresh-"));
  try {
    await mkdir(join(root, "src"), { recursive: true });
    await writeFile(join(root, "src", "main.ts"),
      'import { normalize } from "../lib/normalize";\nexport function start(value: string) { return normalize(value); }\n');
    const initialSnapshot = await scanRepository(root, 1_000, 24);
    const initial = await runShardedAnalysis(root, initialSnapshot, { maxFilesPerShard: 1, concurrency: 1 });
    assert.equal(initial.rebuiltShards, 1);
    assert.ok(initial.entities.relations.some((relation) => relation.type === "depends_on"));

    await mkdir(join(root, "lib"), { recursive: true });
    await writeFile(join(root, "lib", "normalize.ts"),
      "export function normalize(value: string) { return value.trim(); }\n");
    const expandedSnapshot = await scanRepository(root, 1_000, 24);
    const expanded = await runShardedAnalysis(root, expandedSnapshot, { maxFilesPerShard: 1, concurrency: 1 });

    assert.equal(expanded.cacheHits, 1, "unchanged source shard should reuse its AST");
    assert.equal(expanded.rebuiltShards, 1, "only the newly added source shard should parse");
    assert.equal((expanded.portfolio.execution as { graphRefreshes: number }).graphRefreshes, 1);
    const source = expanded.entities.entities.find((entity) => entity.name === "src/main.ts");
    const target = expanded.entities.entities.find((entity) => entity.name === "lib/normalize.ts");
    assert.ok(source && target);
    assert.ok(expanded.entities.relations.some((relation) =>
      relation.type === "imports" && relation.source === source.id && relation.target === target.id));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});


test("实体图构建规则升级只刷新缓存图，不重新解析未变化 AST", async () => {
  const root = await mkdtemp(join(tmpdir(), "legacy-shard-graph-version-"));
  try {
    await mkdir(join(root, "src"), { recursive: true });
    await writeFile(join(root, "src", "main.ts"), "export function run() { return 1; }\n");
    const snapshot = await scanRepository(root, 1_000, 24);
    const first = await runShardedAnalysis(root, snapshot, { maxFilesPerShard: 1, concurrency: 1 });
    const shard = first.manifest.shards[0]!;
    const checkpointPath = join(root, ".legacy-modernization", "shards", shard.id, "checkpoint.json");
    const checkpoint = JSON.parse(await readFile(checkpointPath, "utf8")) as Record<string, unknown>;
    checkpoint.graphFingerprint = "old-entity-graph-builder-version";
    await writeFile(checkpointPath, JSON.stringify(checkpoint, null, 2) + "\n");

    const refreshed = await runShardedAnalysis(root, snapshot, { maxFilesPerShard: 1, concurrency: 1 });
    assert.equal(refreshed.cacheHits, 1);
    assert.equal(refreshed.rebuiltShards, 0);
    assert.equal((refreshed.portfolio.execution as { graphRefreshes: number }).graphRefreshes, 1);
    assert.equal(refreshed.manifest.graphFingerprint.length, 64);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});


test("分片缓存合并后仍可沿 import alias 与 re-export 解析调用", async () => {
  const root = await mkdtemp(join(tmpdir(), "legacy-shard-module-reexports-"));
  try {
    await mkdir(join(root, "src"), { recursive: true });
    await mkdir(join(root, "lib"), { recursive: true });
    await writeFile(join(root, "src", "main.ts"), [
      'import { clean as normalizeText } from "../lib/facade";',
      "export function start(value: string) { return normalizeText(value); }",
      "",
    ].join("\n"));
    await writeFile(join(root, "lib", "facade.ts"),
      'export { normalize as clean } from "./normalize";\n');
    await writeFile(join(root, "lib", "normalize.ts"),
      "export function normalize(value: string) { return value.trim(); }\n");

    const snapshot = await scanRepository(root, 1_000, 24);
    const first = await runShardedAnalysis(root, snapshot, { maxFilesPerShard: 1, concurrency: 1 });
    assert.equal(first.manifest.shardCount, 3);
    const merged = first.entities;
    const source = merged.entities.find((entity) =>
      entity.type === "symbol" && entity.name === "start" && entity.source?.path === "src/main.ts");
    const target = merged.entities.find((entity) =>
      entity.type === "symbol" && entity.name === "normalize" && entity.source?.path === "lib/normalize.ts");
    assert.ok(source && target);
    const call = merged.relations.find((relation) =>
      relation.type === "calls" && relation.source === source.id);
    assert.equal(call?.target, target.id);
    assert.equal(call?.evidence.resolution, "resolved");
    assert.deepEqual(call?.evidence.resolver, {
      id: "module-export-call-resolver", version: "1.0.0", strategy: "named-import-reexport-chain",
    });

    const cached = await runShardedAnalysis(root, snapshot, { maxFilesPerShard: 1, concurrency: 1 });
    assert.equal(cached.cacheHits, 3);
    assert.equal(cached.rebuiltShards, 0);
    const cachedSource = cached.entities.entities.find((entity) =>
      entity.type === "symbol" && entity.name === "start" && entity.source?.path === "src/main.ts");
    const cachedCall = cached.entities.relations.find((relation) =>
      relation.type === "calls" && relation.source === cachedSource?.id);
    assert.equal(cachedCall?.target, target.id);
    assert.equal(cachedCall?.evidence.resolution, "resolved");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
