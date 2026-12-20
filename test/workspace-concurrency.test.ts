import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { initializeArtifactLayout } from "../src/storage/artifacts.js";
import { withWorkspaceLock } from "../src/storage/workspace-lock.js";

test("workspace metadata lock serializes concurrent writers across promises", async () => {
  const root = await mkdtemp(join(tmpdir(), "legacy-workspace-lock-"));
  try {
    await initializeArtifactLayout(root);
    let active = 0;
    let maximumActive = 0;
    let completed = 0;
    await Promise.all(Array.from({ length: 8 }, async () => {
      await withWorkspaceLock(root, async () => {
        active += 1;
        maximumActive = Math.max(maximumActive, active);
        await new Promise((resolve) => setTimeout(resolve, 10));
        completed += 1;
        active -= 1;
      });
    }));
    assert.equal(completed, 8);
    assert.equal(maximumActive, 1);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
