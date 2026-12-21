import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import test from "node:test";
import { createSafeRootFileReader, readFileWithinRoot } from "../src/storage/safe-read.js";

test("safe root reader accepts an in-root regular file and applies byte limits", async () => {
  const root = await mkdtemp(join(tmpdir(), "legacy-safe-read-"));
  try {
    await mkdir(join(root, "src"), { recursive: true });
    await writeFile(join(root, "src", "main.cbl"), "PROGRAM-ID. MAIN.\n");
    const read = await createSafeRootFileReader(root);
    assert.equal((await read("src/main.cbl", 128)).toString("utf8"), "PROGRAM-ID. MAIN.\n");
    await assert.rejects(readFileWithinRoot(root, "src/main.cbl", 4), /超过读取大小上限/);
    await assert.rejects(read("../outside.txt", 128), /非法片段|越过仓库根目录/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("safe root reader rejects a file symlink and a directory symlink escaping root", async () => {
  const root = await mkdtemp(join(tmpdir(), "legacy-safe-read-links-"));
  const outside = await mkdtemp(join(tmpdir(), "legacy-safe-read-outside-"));
  try {
    await mkdir(join(root, "src"), { recursive: true });
    await mkdir(join(root, "internal-target"), { recursive: true });
    await writeFile(join(root, "internal-target", "internal.cbl"), "INTERNAL DATA\n");
    await symlink(join(root, "internal-target"), join(root, "internal-link"), "dir");
    await mkdir(join(outside, "private"), { recursive: true });
    await writeFile(join(outside, "private", "secret.cbl"), "SECRET DATA\n");
    await symlink(join(outside, "private", "secret.cbl"), join(root, "src", "linked.cbl"));
    await symlink(join(outside, "private"), join(root, "linked-dir"), "dir");

    const read = await createSafeRootFileReader(root);
    await assert.rejects(read("src/linked.cbl", 1024), /普通文件|符号链接|ELOOP/);
    await assert.rejects(read("linked-dir/secret.cbl", 1024), /越过仓库根目录|普通文件|符号链接|ELOOP/);
    await assert.rejects(read("internal-link/internal.cbl", 1024), /路径的文件或目录组件不能是符号链接/);
  } finally {
    await rm(root, { recursive: true, force: true });
    await rm(outside, { recursive: true, force: true });
  }
});
