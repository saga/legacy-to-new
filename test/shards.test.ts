import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { scanRepository } from "../src/discovery/scanner.js";
import { runShardedAnalysis } from "../src/discovery/shards.js";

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
    const hasCobolGrammar = existsSync(join(process.cwd(), "src/parsers/cobol/tree-sitter-cobol.wasm"));
    const coverage = result.portfolio.coverage as {
      inventoryFiles: number;
      unparsedSourceFiles: { files: number; byExtension: Record<string, number> };
    };
    assert.equal(result.ast.coverage?.status, "partial");
    assert.equal(result.ast.coverage?.discoveredSourceFiles, 3);
    assert.equal(coverage.inventoryFiles, 3);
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
