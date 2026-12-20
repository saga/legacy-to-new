import assert from "node:assert/strict";
import test from "node:test";
import { loadConfig } from "../../src/config.js";

const ENV_KEYS = ["AI_PROVIDER", "AI_MODEL", "AI_TIMEOUT_MS", "COPILOT_MODEL", "TENCENT_MODEL"] as const;

function withEnv(values: Partial<Record<(typeof ENV_KEYS)[number], string | undefined>>, run: () => void): void {
  const previous = new Map(ENV_KEYS.map((key) => [key, process.env[key]]));
  try {
    for (const key of ENV_KEYS) {
      const value = values[key];
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    run();
  } finally {
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

test("provider-specific defaults and shared model override are resolved", () => {
  withEnv({ AI_PROVIDER: "tencent", TENCENT_MODEL: "deepseek-test", AI_MODEL: undefined }, () => {
    assert.deepEqual(loadConfig(), {
      provider: "tencent",
      model: "deepseek-test",
      timeoutMs: 180_000,
    });
  });

  withEnv({ AI_PROVIDER: "tencent", TENCENT_MODEL: undefined, AI_MODEL: undefined }, () => {
    assert.equal(loadConfig().model, "hy4flash");
  });

  withEnv({ AI_PROVIDER: "copilot", COPILOT_MODEL: "gpt-test", AI_MODEL: "shared-model" }, () => {
    assert.equal(loadConfig().model, "shared-model");
  });
});

test("CLI overrides take precedence and invalid configuration fails closed", () => {
  withEnv({ AI_PROVIDER: "copilot", AI_MODEL: "env-model", AI_TIMEOUT_MS: "12000" }, () => {
    assert.deepEqual(loadConfig({ provider: "tencent", model: "cli-model", timeoutMs: 15_000 }), {
      provider: "tencent",
      model: "cli-model",
      timeoutMs: 15_000,
    });
    assert.throws(() => loadConfig({ provider: "untrusted" }), /AI_PROVIDER/);
    assert.throws(() => loadConfig({ timeoutMs: 10 }), /AI_TIMEOUT_MS/);
  });
});
