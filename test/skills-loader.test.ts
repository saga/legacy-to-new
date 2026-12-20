import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import test from "node:test";
import { loadCapabilitySkill } from "../src/skills/loader.js";

const skillText = `---
name: test-capability
description: test
metadata:
  kind: capability
  version: 1
---
Test body.
`;

test("skill loader rejects skill directory symlinks that escape skills root", async () => {
  const root = await mkdtemp(join(tmpdir(), "legacy-skill-symlink-"));
  try {
    const skills = join(root, "skills", "capabilities");
    const outside = join(root, "outside");
    await mkdir(skills, { recursive: true });
    await mkdir(outside, { recursive: true });
    await writeFile(join(outside, "SKILL.md"), skillText);
    await symlink(outside, join(skills, "escape"), "dir");
    await assert.rejects(loadCapabilitySkill(root, "escape"), /outside skills root/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("skill loader rejects a symlinked SKILL.md file", async () => {
  const root = await mkdtemp(join(tmpdir(), "legacy-skill-file-symlink-"));
  try {
    const skill = join(root, "skills", "capabilities", "example");
    const outside = join(root, "outside");
    await mkdir(skill, { recursive: true });
    await mkdir(outside, { recursive: true });
    await writeFile(join(outside, "SKILL.md"), skillText);
    await symlink(join(outside, "SKILL.md"), join(skill, "SKILL.md"));
    await assert.rejects(loadCapabilitySkill(root, "example"), /regular, non-symlink file/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("skill loader continues to accept an in-root capability file", async () => {
  const root = await mkdtemp(join(tmpdir(), "legacy-skill-valid-"));
  try {
    const skill = join(root, "skills", "capabilities", "example");
    await mkdir(skill, { recursive: true });
    await writeFile(join(skill, "SKILL.md"), skillText);
    const loaded = await loadCapabilitySkill(root, "example");
    assert.equal(loaded.name, "test-capability");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
