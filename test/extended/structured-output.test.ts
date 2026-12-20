import assert from "node:assert/strict";
import test from "node:test";
import { z } from "zod";
import type { AgentProvider, TextGenerationRequest, TextGenerationResult } from "../../src/agents/types.js";
import { generateStructuredOutputWithRetry } from "../../src/agents/structured.js";

function makeProvider(generate: (request: TextGenerationRequest) => Promise<TextGenerationResult>): AgentProvider {
  return { id: "tencent", generateText: generate };
}

const schema = z.object({ value: z.string().min(1) });

test("结构化模型调用遇到 429 时有限退避重试，不发送错误的 JSON repair 请求", async () => {
  let calls = 0;
  const provider = makeProvider(async () => {
    calls += 1;
    if (calls === 1) throw Object.assign(new Error("HTTP 429"), { status: 429 });
    return {
      text: JSON.stringify({ value: "recovered" }),
      provider: "tencent",
      model: "retry-test-model",
      durationMs: 1,
    };
  });
  const result = await generateStructuredOutputWithRetry(
    provider,
    { prompt: "Generate JSON.", systemPrompt: "Return the schema.", timeoutMs: 10_000 },
    schema,
    "retry-test",
    { attempts: 2, initialDelayMs: 0, maxDelayMs: 0 },
  );
  assert.deepEqual(result.data, { value: "recovered" });
  assert.equal(result.repairAttempts, 0);
  assert.equal(calls, 2);
});

test("结构化模型调用遇到认证错误不重试", async () => {
  let calls = 0;
  const provider = makeProvider(async () => {
    calls += 1;
    throw Object.assign(new Error("HTTP 401"), { status: 401 });
  });
  await assert.rejects(
    generateStructuredOutputWithRetry(
      provider,
      { prompt: "Generate JSON.", systemPrompt: "Return the schema.", timeoutMs: 10_000 },
      schema,
      "no-auth-retry",
      { attempts: 4, initialDelayMs: 0, maxDelayMs: 0 },
    ),
    /HTTP 401/,
  );
  assert.equal(calls, 1);
});
