import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, stat, symlink, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { appendWorkspaceFile, readArtifact, readWorkspaceFile, writeArtifact, writeWorkspaceFile } from "../../src/storage/artifacts.js";

test("workspace files support nested shard artifacts and reject path traversal", async () => {
  const root = await mkdtemp(join(tmpdir(), "legacy-workspace-files-"));
  try {
    await writeWorkspaceFile(root, "shards/shard-a/checkpoint.json", "{\n  \"ok\": true\n}\n");
    assert.match((await readWorkspaceFile(root, "shards/shard-a/checkpoint.json"))!, /"ok": true/);
    await appendWorkspaceFile(root, "logs/run.jsonl", "{\"sequence\":1}\n");
    assert.match((await readWorkspaceFile(root, "logs/run.jsonl"))!, /sequence/);
    await assert.rejects(writeWorkspaceFile(root, "../outside.json", "{}"), /工作区路径包含非法片段/);
    await assert.rejects(readWorkspaceFile(root, "shards/../../outside.json"), /工作区路径包含非法片段/);
  } finally { await rm(root, { recursive: true, force: true }); }
});
