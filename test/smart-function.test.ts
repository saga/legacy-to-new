import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { z } from "zod";
import { prepareSmartFuncRequest } from "../src/agents/smart-function.js";

const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 0]);

async function withWorkspace(run: (root: string) => Promise<void>): Promise<void> {
  const root = await mkdtemp(join(tmpdir(), "legacy-to-new-smartfunc-test-"));
  try { await run(root); }
  finally { await rm(root, { recursive: true, force: true }); }
}

test("SmartFunc 将文本、文本文件和截图整理为同一次 provider 请求", async () => {
  await withWorkspace(async (root) => {
    await mkdir(join(root, "docs"));
    await writeFile(join(root, "docs", "notes.txt"), "业务规则：金额必须大于零。");
    await writeFile(join(root, "screen.png"), png);
    const request = await prepareSmartFuncRequest({
      prompt: "提取业务规则",
      context: [
        { type: "text", name: "说明", text: "只分析，不修改文件。" },
        { type: "file", path: "docs/notes.txt" },
        { type: "image", path: "screen.png" },
      ],
      schema: z.object({ rules: z.array(z.string()) }),
      cwd: root,
    });
    assert.match(request.prompt, /业务规则：金额必须大于零/);
    assert.match(request.prompt, /只分析，不修改文件/);
    assert.equal(request.images?.length, 1);
    assert.equal(request.images?.[0]?.mimeType, "image/png");
    assert.equal(request.images?.[0]?.displayName, "screen.png");
    assert.deepEqual(Buffer.from(request.images![0]!.data), png);
    assert.equal(request.cwd, root);
  });
});

test("SmartFunc 拒绝路径穿越和符号链接文件", async () => {
  await withWorkspace(async (root) => {
    await writeFile(join(root, "outside.txt"), "secret");
    await symlink(join(root, "outside.txt"), join(root, "linked.txt"));
    await assert.rejects(
      prepareSmartFuncRequest({
        prompt: "read",
        context: [{ type: "file", path: "../outside.txt" }],
        schema: z.object({ value: z.string() }),
        cwd: root,
      }),
      /非法片段|越过仓库根目录/,
    );
    await assert.rejects(
      prepareSmartFuncRequest({
        prompt: "read",
        context: [{ type: "file", path: "linked.txt" }],
        schema: z.object({ value: z.string() }),
        cwd: root,
      }),
      /符号链接/,
    );
  });
});

test("SmartFunc 检查截图媒体类型，并限制单次图片数量", async () => {
  await withWorkspace(async (root) => {
    await assert.rejects(
      prepareSmartFuncRequest({
        prompt: "inspect",
        context: [{ type: "image", data: Buffer.from("not an image"), mimeType: "image/png" }],
        schema: z.object({ description: z.string() }),
        cwd: root,
      }),
      /媒体类型不匹配/,
    );
    const tooMany = Array.from({ length: 5 }, (_, index) => ({
      type: "image" as const,
      data: png,
      mimeType: "image/png" as const,
      name: "shot-" + index + ".png",
    }));
    await assert.rejects(
      prepareSmartFuncRequest({
        prompt: "inspect",
        context: tooMany,
        schema: z.object({ description: z.string() }),
        cwd: root,
      }),
      /最多接受 4 张图片/,
    );
  });
});
