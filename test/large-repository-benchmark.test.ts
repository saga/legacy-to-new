import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import test from "node:test";

const execFileAsync = promisify(execFile);

test("大仓库容量基准脚本可以生成小型语料并输出有效的分析指标", async () => {
  const { stdout } = await execFileAsync(process.execPath, [
    "--import", "tsx",
    "scripts/benchmark-large-repository.ts",
    "--loc=1000",
    "--files=5",
    "--shard-size=2",
    "--concurrency=2",
  ], {
    cwd: process.cwd(),
    timeout: 60_000,
    maxBuffer: 2 * 1024 * 1024,
  });
  const report = JSON.parse(stdout) as {
    benchmark: string;
    inventory: { requestedLoc: number; generatedLoc: number; files: number; truncated: boolean };
    shardedAnalysis: {
      shardCount: number;
      analyzedFiles: number;
      parsedFiles: number;
      symbols: number;
      entityNodes: number;
      entityRelations: number;
    };
    cacheReplay?: { cacheHits: number };
    memory: { rssBytes: number; heapUsedBytes: number };
  };
  assert.equal(report.benchmark, "legacy-to-new-large-repository");
  assert.equal(report.inventory.requestedLoc, 1_000);
  assert.equal(report.inventory.generatedLoc, 1_000);
  assert.equal(report.inventory.files, 5);
  assert.equal(report.inventory.truncated, false);
  assert.equal(report.shardedAnalysis.analyzedFiles, 5);
  assert.equal(report.shardedAnalysis.parsedFiles, 5);
  assert.ok(report.shardedAnalysis.shardCount >= 1);
  assert.ok(report.shardedAnalysis.symbols > 0);
  assert.ok(report.shardedAnalysis.entityNodes > 0);
  assert.ok(report.shardedAnalysis.entityRelations > 0);
  assert.equal(report.cacheReplay?.cacheHits, report.shardedAnalysis.shardCount);
  assert.ok(report.memory.rssBytes > 0);
  assert.ok(report.memory.heapUsedBytes > 0);
});
