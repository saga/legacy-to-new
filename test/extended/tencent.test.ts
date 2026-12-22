import assert from "node:assert/strict";
import { createServer } from "node:http";
import test from "node:test";
import {
  generateViaLocalWorkBuddy,
  resolveLocalWorkBuddyConfig,
} from "../../src/agents/workbuddy-local.js";

async function withServer(
  handler: (req: import("node:http").IncomingMessage, res: import("node:http").ServerResponse, body: string) => void,
  run: (url: string) => Promise<void>,
): Promise<void> {
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk) => chunks.push(Buffer.from(chunk)));
    req.on("end", () => handler(req, res, Buffer.concat(chunks).toString("utf8")));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("测试服务未能监听端口");
  try {
    await run("http://127.0.0.1:" + address.port + "/skills/vlm/chat");
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

test("本地 WorkBuddy 配置必须同时具备 URL、令牌与上下文", () => {
  assert.equal(resolveLocalWorkBuddyConfig({}), undefined);
  assert.equal(resolveLocalWorkBuddyConfig({
    WORKBUDDY_VLM_CHAT_URL: "http://127.0.0.1:1/chat",
    WORKBUDDY_VLM_AUTH_TOKEN: "token",
  }), undefined);
  assert.deepEqual(resolveLocalWorkBuddyConfig({
    WORKBUDDY_VLM_CHAT_URL: " http://127.0.0.1:1/chat ",
    WORKBUDDY_VLM_AUTH_TOKEN: " token ",
    WORKBUDDY_VLM_CONTEXT: " context ",
  }), {
    url: "http://127.0.0.1:1/chat",
    token: "token",
    context: "context",
  });
});

test("本地 WorkBuddy 代理请求携带鉴权头并拼接流式文本", async () => {
  let captured: { auth?: string; context?: string; body?: unknown } = {};
  await withServer((req, res, body) => {
    captured = {
      auth: req.headers.authorization,
      context: req.headers["x-workbuddy-mcp-context"] as string | undefined,
      body: JSON.parse(body),
    };
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    const chunks = [
      "id: chatcmpl-local-1\r\n" + "event: message\r\n" +
        "data: " + JSON.stringify({ choices: [{ delta: { reasoning_content: "思考" } }] }) + "\r\n\r\n",
      "data: " + JSON.stringify({ choices: [{ delta: { content: "可" } }] }) + "\n\n",
      "data: " + JSON.stringify({ choices: [{ delta: { content: "用" } }] }) + "\n\n",
      "data: " + JSON.stringify({
        choices: [],
        usage: {
          prompt_tokens: 12, completion_tokens: 2, total_tokens: 14,
          prompt_tokens_details: { cached_tokens: 3 },
          completion_tokens_details: { reasoning_tokens: 5 },
        },
      }) + "\n\n",
      "data: [DONE]\n\n",
    ];
    let index = 0;
    const push = (): void => {
      if (index >= chunks.length) {
        res.end();
        return;
      }
      const text = chunks[index++] ?? "";
      // 故意拆分到两次写入，验证跨块缓冲。
      res.write(text.slice(0, 7));
      res.write(text.slice(7));
      setImmediate(push);
    };
    push();
  }, async (url) => {
    const result = await generateViaLocalWorkBuddy({
      prompt: "只回答两个字：可用",
      systemPrompt: "只输出文本。",
      model: "hy4flash",
      cwd: process.cwd(),
      timeoutMs: 10_000,
    }, { url, token: "local-token", context: "local-context" }, {
      model: "hy4flash",
      timeoutMs: 10_000,
    });
    assert.equal(result.text, "可用");
    assert.equal(result.model, "hy4flash");
    assert.equal(result.requestId, "chatcmpl-local-1");
    assert.deepEqual(result.usage, {
      inputTokens: 12, outputTokens: 2, totalTokens: 14,
      cachedInputTokens: 3, reasoningTokens: 5,
    });
    assert.equal(captured.auth, "Bearer local-token");
    assert.equal(captured.context, "local-context");
    assert.deepEqual(captured.body, {
      model: "hy4flash",
      messages: [
        { role: "system", content: "只输出文本。" },
        { role: "user", content: "只回答两个字：可用" },
      ],
      stream: true,
    });
  });
});

test("本地 WorkBuddy 代理把截图作为 OpenAI image_url 内容发送", async () => {
  const image = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  let captured: unknown;
  await withServer((_req, res, body) => {
    captured = JSON.parse(body);
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    res.end("data: " + JSON.stringify({ choices: [{ delta: { content: "已识别" } }] }) + "\n\ndata: [DONE]\n\n");
  }, async (url) => {
    const result = await generateViaLocalWorkBuddy({
      prompt: "描述截图",
      systemPrompt: "只输出结构化前的文本。",
      model: "hy4flash",
      cwd: process.cwd(),
      timeoutMs: 10_000,
      images: [{ data: image, mimeType: "image/png", displayName: "screen.png" }],
    }, { url, token: "local-token", context: "local-context" }, {
      model: "hy4flash",
      timeoutMs: 10_000,
    });
    assert.equal(result.text, "已识别");
  });
  const body = captured as { messages: Array<{ role: string; content: unknown }> };
  const userContent = body.messages[1]?.content as Array<{ type: string; image_url?: { url: string } }>;
  assert.equal(userContent[0]?.type, "text");
  assert.equal(userContent[1]?.type, "image_url");
  assert.equal(userContent[1]?.image_url?.url, "data:image/png;base64," + image.toString("base64"));
});

test("本地 WorkBuddy 代理错误响应转换为中文错误", async () => {
  await withServer((_req, res) => {
    res.writeHead(400, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ code: 11128, msg: "first message is not system prompt" }));
  }, async (url) => {
    await assert.rejects(
      generateViaLocalWorkBuddy({
        prompt: "hi",
        systemPrompt: "sys",
        model: "hy4flash",
        cwd: process.cwd(),
        timeoutMs: 10_000,
      }, { url, token: "t", context: "c" }, { model: "hy4flash", timeoutMs: 10_000 }),
      /WorkBuddy 本地模型代理调用失败（HTTP 400：first message is not system prompt）/,
    );
  });
});

test("本地 WorkBuddy 代理空响应被拒绝", async () => {
  await withServer((_req, res) => {
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    res.end("data: " + JSON.stringify({ choices: [{ delta: { reasoning_content: "只有思考" } }] }) + "\n\ndata: [DONE]\n\n");
  }, async (url) => {
    await assert.rejects(
      generateViaLocalWorkBuddy({
        prompt: "hi",
        systemPrompt: "sys",
        model: "hy4flash",
        cwd: process.cwd(),
        timeoutMs: 10_000,
      }, { url, token: "t", context: "c" }, { model: "hy4flash", timeoutMs: 10_000 }),
      /未返回 assistant 文本内容/,
    );
  });
});

test("本地 WorkBuddy 代理拒绝无限增长的流式模型输出", async () => {
  await withServer((_req, res) => {
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    const oversized = "x".repeat(4 * 1024 * 1024 + 1);
    res.end("data: " + JSON.stringify({ choices: [{ delta: { content: oversized } }] }) + "\n\ndata: [DONE]\n\n");
  }, async (url) => {
    await assert.rejects(
      generateViaLocalWorkBuddy({
        prompt: "hi", systemPrompt: "sys", model: "hy4flash",
        cwd: process.cwd(), timeoutMs: 20_000,
      }, { url, token: "t", context: "c" }, { model: "hy4flash", timeoutMs: 20_000 }),
      /超过字符上限|SSE 行缓存超过大小上限|单个 SSE 事件超过大小上限/,
    );
  });
});


test("共享 TextGenerationResult Contract 拒绝超过统一字符预算的输出", async () => {
  const { MAX_TEXT_GENERATION_RESPONSE_CHARS, TextGenerationResultSchema } =
    await import("../../src/contracts/index.js");
  const result = {
    text: "x".repeat(MAX_TEXT_GENERATION_RESPONSE_CHARS + 1),
    provider: "tencent", model: "test", durationMs: 0,
  };
  assert.equal(TextGenerationResultSchema.safeParse({
    ...result, text: result.text.slice(0, MAX_TEXT_GENERATION_RESPONSE_CHARS),
  }).success, true);
  assert.equal(TextGenerationResultSchema.safeParse(result).success, false);
});
