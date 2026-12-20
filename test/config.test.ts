import assert from "node:assert/strict";
import test from "node:test";
import { loadConfig } from "../src/config.js";

const ENV_KEYS = [
  "AI_PROVIDER", "AI_MODEL", "AI_TIMEOUT_MS", "COPILOT_MODEL", "TENCENT_MODEL",
  "WORKBUDDY_VLM_CHAT_URL", "WORKBUDDY_VLM_AUTH_TOKEN", "WORKBUDDY_VLM_CONTEXT",
] as const;

function withEnv(values: Partial<Record<(typeof ENV_KEYS)[number], string>>, run: () => void): void {
  const previous = new Map<string, string | undefined>();
  for (const key of ENV_KEYS) {
    previous.set(key, process.env[key]);
    delete process.env[key];
  }
  for (const [key, value] of Object.entries(values)) process.env[key] = value;
  try {
    run();
  } finally {
    for (const key of ENV_KEYS) {
      const value = previous.get(key);
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

test("宿主注入本地模型代理且未显式指定提供方时默认使用 tencent", () => {
  withEnv({
    WORKBUDDY_VLM_CHAT_URL: "http://127.0.0.1/v1/chat",
    WORKBUDDY_VLM_AUTH_TOKEN: "token",
    WORKBUDDY_VLM_CONTEXT: "context",
  }, () => {
    const config = loadConfig();
    assert.equal(config.provider, "tencent");
    assert.equal(config.model, "hy4flash");
  });
});

test("未注入本地模型代理时默认保持 copilot", () => {
  withEnv({}, () => {
    assert.equal(loadConfig().provider, "copilot");
    assert.equal(loadConfig().model, "auto");
  });
});

test("显式 AI_PROVIDER 与调用覆盖优先于默认提供方", () => {
  withEnv({
    AI_PROVIDER: "copilot",
    WORKBUDDY_VLM_CHAT_URL: "http://127.0.0.1/v1/chat",
    WORKBUDDY_VLM_AUTH_TOKEN: "token",
    WORKBUDDY_VLM_CONTEXT: "context",
  }, () => {
    assert.equal(loadConfig().provider, "copilot");
    assert.equal(loadConfig({ provider: "tencent" }).provider, "tencent");
  });
});
