import assert from "node:assert/strict";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { appendWorkspaceFile, readArtifact, readWorkspaceFile, writeArtifact, writeWorkspaceFile } from "../src/storage/artifacts.js";

test("artifacts are atomically written with owner-only permissions", async () => {
  const root = await mkdtemp(join(tmpdir(), "legacy-artifacts-"));
  try {
    const path = await writeArtifact(root, "assessment.md", "# Assessment\n");
    assert.equal(await readArtifact(root, "assessment.md"), "# Assessment\n");
    const info = await stat(path);
    assert.equal(info.mode & 0o777, 0o600);
    assert.equal(await readArtifact(root, "missing.md"), undefined);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("artifact names cannot escape the output directory", async () => {
  const root = await mkdtemp(join(tmpdir(), "legacy-artifacts-path-"));
  try {
    await assert.rejects(writeArtifact(root, "../outside.md", "not allowed"), /Invalid artifact name/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});


test("workspace files support nested shard artifacts and reject path traversal", async () => {
  const root = await mkdtemp(join(tmpdir(), "legacy-workspace-files-"));
  try {
    await writeWorkspaceFile(root, "shards/shard-a/checkpoint.json", "{\n  \"ok\": true\n}\n");
    assert.match((await readWorkspaceFile(root, "shards/shard-a/checkpoint.json"))!, /"ok": true/);
    await appendWorkspaceFile(root, "logs/run.jsonl", "{\"sequence\":1}\n");
    assert.match((await readWorkspaceFile(root, "logs/run.jsonl"))!, /sequence/);
    await assert.rejects(writeWorkspaceFile(root, "../outside.json", "{}"), /Invalid workspace file path/);
    await assert.rejects(readWorkspaceFile(root, "shards/../../outside.json"), /Invalid workspace file path/);
  } finally { await rm(root, { recursive: true, force: true }); }
});
