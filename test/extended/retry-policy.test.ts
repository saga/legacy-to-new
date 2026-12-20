import assert from "node:assert/strict";
import test from "node:test";
import { isRetryableAgentError } from "../../src/agents/retry-policy.js";

test("只重试明确的瞬时网络和服务端错误", () => {
  assert.equal(isRetryableAgentError(Object.assign(new Error("连接重置"), { code: "ECONNRESET" })), true);
  assert.equal(isRetryableAgentError(Object.assign(new Error("temporary DNS failure"), { code: "EAI_AGAIN" })), true);
  assert.equal(isRetryableAgentError(Object.assign(new Error("HTTP 503"), { status: 503 })), true);
  assert.equal(isRetryableAgentError(Object.assign(new Error("HTTP 429"), { statusCode: 429 })), true);
  assert.equal(isRetryableAgentError(new Error("rate limit exceeded")), true);
});

test("认证、超时、取消、输入及其他永久错误不重试", () => {
  assert.equal(isRetryableAgentError(Object.assign(new Error("HTTP 400"), { status: 400 })), false);
  assert.equal(isRetryableAgentError(Object.assign(new Error("HTTP 401"), { status: 401 })), false);
  assert.equal(isRetryableAgentError(new Error("request timed out")), false);
  assert.equal(isRetryableAgentError(Object.assign(new Error("socket timeout"), { code: "ECONNRESET" })), false);
  assert.equal(isRetryableAgentError(Object.assign(new Error("cancelled"), { name: "AbortError" })), false);
  assert.equal(isRetryableAgentError(new Error("invalid structured JSON output")), false);
  assert.equal(isRetryableAgentError(new Error("未知错误")), false);
});

test("可识别包装错误中的 cause", () => {
  const error = new Error("模型请求失败", { cause: Object.assign(new Error("连接重置"), { code: "ECONNRESET" }) });
  assert.equal(isRetryableAgentError(error), true);
});
