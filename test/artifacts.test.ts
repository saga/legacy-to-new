import assert from "node:assert/strict";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { readArtifact, writeArtifact } from "../src/storage/artifacts.js";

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
