import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { initializeArtifactLayout } from "../src/storage/artifacts.js";
import { withWorkspaceLock, withWorkspaceRunLock } from "../src/storage/workspace-lock.js";

test("workspace metadata lock serializes concurrent state transactions", async () => {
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

test("workspace run lock serializes separate Node processes", async () => {
  const root = await mkdtemp(join(tmpdir(), "legacy-workspace-process-lock-"));
  try {
    await initializeArtifactLayout(root);
    const moduleUrl = new URL("../src/storage/workspace-lock.ts", import.meta.url).href;
    const newline = String.fromCharCode(10);
    const program = [
      'import { appendFile } from "node:fs/promises";',
      'import { join } from "node:path";',
      'import { withWorkspaceRunLock } from ' + JSON.stringify(moduleUrl) + ';',
      'const root = process.argv[1];',
      'await withWorkspaceRunLock(root, async () => {',
      '  await appendFile(join(root, "events.jsonl"), JSON.stringify({type:"start", at:Date.now(), pid:process.pid}) + ' + JSON.stringify(newline) + ');',
      '  await new Promise((resolve) => setTimeout(resolve, 120));',
      '  await appendFile(join(root, "events.jsonl"), JSON.stringify({type:"end", at:Date.now(), pid:process.pid}) + ' + JSON.stringify(newline) + ');',
      '});',
    ].join(newline);
    const launch = (): Promise<void> => new Promise((resolve, reject) => {
      const child = spawn(process.execPath, ["--import", "tsx", "--input-type=module", "-e", program, root], {
        cwd: process.cwd(), stdio: "ignore",
      });
      child.once("error", reject);
      child.once("exit", (code) => code === 0 ? resolve() : reject(new Error("lock test child exited with " + code)));
    });
    await Promise.all([launch(), launch()]);
    const raw = await readFile(join(root, "events.jsonl"), "utf8");
    const events = raw.trim().split(newline)
      .map((line) => JSON.parse(line) as { type: "start" | "end"; at: number });
    assert.equal(events.length, 4);
    let active = 0;
    let maximumActive = 0;
    for (const event of events.sort((a, b) => a.at - b.at || (a.type === "end" ? -1 : 1))) {
      active += event.type === "start" ? 1 : -1;
      maximumActive = Math.max(maximumActive, active);
    }
    assert.equal(maximumActive, 1);
    assert.equal(active, 0);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});


test("dead reaper lease left by a terminated process can be recovered", async () => {
  const root = await mkdtemp(join(tmpdir(), "legacy-stale-reaper-"));
  try {
    const { mkdir, writeFile, utimes } = await import("node:fs/promises");
    const { hostname } = await import("node:os");
    const lockDirectory = join(root, ".legacy-modernization", "locks");
    await mkdir(lockDirectory, { recursive: true });
    const deadPid = 2_000_000_000;
    const deadOwner = JSON.stringify({
      token: "abandoned-lock-token", pid: deadPid, host: hostname(),
      acquiredAt: new Date(Date.now() - 120_000).toISOString(),
    });
    const oldTime = new Date(Date.now() - 120_000);
    await writeFile(join(lockDirectory, "run.lock"), deadOwner);
    await writeFile(join(lockDirectory, "run.reclaim"), deadOwner);
    await utimes(join(lockDirectory, "run.lock"), oldTime, oldTime);
    await utimes(join(lockDirectory, "run.reclaim"), oldTime, oldTime);
    let acquired = false;
    await withWorkspaceRunLock(root, async () => { acquired = true; }, { abandonedLockMs: 1_000 });
    assert.equal(acquired, true);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("workspace lock owner files reject symlinks rather than reading external metadata", async () => {
  const root = await mkdtemp(join(tmpdir(), "legacy-lock-symlink-"));
  const outside = await mkdtemp(join(tmpdir(), "legacy-lock-outside-"));
  try {
    const lockDirectory = join(root, ".legacy-modernization", "locks");
    await (await import("node:fs/promises")).mkdir(lockDirectory, { recursive: true });
    const external = join(outside, "foreign-lock.json");
    await (await import("node:fs/promises")).writeFile(external, JSON.stringify({
      token: "foreign", pid: 1, host: "elsewhere", acquiredAt: new Date().toISOString(),
    }));
    await (await import("node:fs/promises")).symlink(external, join(lockDirectory, "run.lock"));
    await assert.rejects(
      withWorkspaceRunLock(root, async () => undefined),
      /符号链接|工作区锁必须是普通文件/,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
    await rm(outside, { recursive: true, force: true });
  }
});
