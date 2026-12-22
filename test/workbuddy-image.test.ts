import assert from "node:assert/strict";
import { createServer } from "node:http";
import test from "node:test";
import { generateViaLocalWorkBuddy } from "../src/agents/workbuddy-local.js";

test("WorkBuddy 本地代理将 SmartFunc 截图作为 image_url 附件发送", async () => {
  const image = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  let captured: { messages: Array<{ role: string; content: unknown }> } | undefined;
  const server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk) => chunks.push(Buffer.from(chunk)));
    request.on("end", () => {
      captured = JSON.parse(Buffer.concat(chunks).toString("utf8")) as typeof captured;
      response.writeHead(200, { "Content-Type": "text/event-stream" });
      response.end(
        "data: " + JSON.stringify({ choices: [{ delta: { content: "已识别" } }] }) +
        "\n\ndata: [DONE]\n\n",
      );
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("测试服务未能监听端口");

  try {
    const result = await generateViaLocalWorkBuddy({
      prompt: "描述截图",
      systemPrompt: "只输出文本。",
      model: "hy4flash",
      cwd: process.cwd(),
      timeoutMs: 10_000,
      images: [{ data: image, mimeType: "image/png", displayName: "screen.png" }],
    }, {
      url: "http://127.0.0.1:" + address.port + "/chat",
      token: "local-token",
      context: "local-context",
    }, { model: "hy4flash", timeoutMs: 10_000 });

    assert.equal(result.text, "已识别");
    const content = captured?.messages[1]?.content as Array<{
      type: string;
      image_url?: { url: string };
    }>;
    assert.equal(content[0]?.type, "text");
    assert.equal(content[1]?.type, "image_url");
    assert.equal(content[1]?.image_url?.url, "data:image/png;base64," + image.toString("base64"));
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
