import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { scanRepository } from "../src/discovery/scanner.js";
import { runShardedAnalysis } from "../src/discovery/shards.js";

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
