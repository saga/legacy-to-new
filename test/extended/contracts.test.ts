import assert from "node:assert/strict";
import test from "node:test";
import { z } from "zod";
import { generateStructuredOutput } from "../../src/agents/structured.js";
import type { AgentProvider, TextGenerationRequest, TextGenerationResult } from "../../src/agents/types.js";
import { parseJsonWithSchema, WorkspaceContextSchema } from "../../src/contracts/index.js";

test("结构化输出使用 Zod JSON Schema 校验，并对一次格式错误进行修复", async () => {
  const responses = ['{"value":42}', '{"value":"通过"}'];
  const requests: TextGenerationRequest[] = [];
  const provider: AgentProvider = {
    id: "tencent",
    async generateText(request): Promise<TextGenerationResult> {
      requests.push(request);
      return { text: responses.shift() ?? "{}", provider: "tencent", model: "test", durationMs: 1 };
    },
  };
  const output = await generateStructuredOutput(
    provider,
    { prompt: "生成结果", systemPrompt: "遵循证据", cwd: process.cwd() },
    z.object({ value: z.string() }),
    "contract-test",
  );
  assert.deepEqual(output.data, { value: "通过" });
  assert.equal(output.repairAttempts, 1);
  assert.equal(requests.length, 2);
  assert.match(requests[0]!.systemPrompt, /JSON Schema/);
});

test("持续违反 Contract 的模型输出会失败，不会变成正式产物", async () => {
  const provider: AgentProvider = {
    id: "copilot",
    async generateText(): Promise<TextGenerationResult> {
      return { text: '{"value":false}', provider: "copilot", durationMs: 1 };
    },
  };
  await assert.rejects(
    generateStructuredOutput(provider, { prompt: "生成", systemPrompt: "系统", cwd: process.cwd() },
      z.object({ value: z.string() }), "invalid-output"),
    /结构化 Contract/,
  );
});

test("工作区 JSON Contract 拒绝字段类型错误", () => {
  assert.throws(() => parseJsonWithSchema(
    JSON.stringify({ schemaVersion: 2, target: { root: 42 } }),
    WorkspaceContextSchema,
    "context.json",
  ), /不符合 Contract/);
});
