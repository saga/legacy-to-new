import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULT_AGENT_ROUTING, resolveAgentSelection, validateAgentRouting } from "../src/agents/routing.js";
import type { AppConfig } from "../src/config.js";

const base: AppConfig = { provider: "copilot", model: "base-model", timeoutMs: 20_000 };

test("model routing resolves agent overrides before skill and default profiles", () => {
  const routing = validateAgentRouting({
    ...DEFAULT_AGENT_ROUTING,
    profiles: {
      strong: { provider: "copilot", model: "opus-model" },
      balanced: { provider: "copilot", model: "sonnet-model" },
      economy: { provider: "tencent", model: "luna-model" },
    },
    skills: { "modernization-assessment": "strong" },
    agents: { "assessment.risks": "economy" },
  });
  assert.deepEqual(resolveAgentSelection(base, routing, "modernization-assessment", "assessment.risks"), {
    profile: "economy", provider: "tencent", model: "luna-model", timeoutMs: 20_000,
  });
  assert.equal(resolveAgentSelection(base, routing, "modernization-assessment", "assessment.synthesis").model, "opus-model");
  assert.equal(resolveAgentSelection(base, routing, "unknown-skill", "unknown-agent").model, "sonnet-model");
  const switchedProvider = validateAgentRouting({
    schemaVersion: 1, defaultProfile: "balanced",
    profiles: { balanced: { provider: "tencent" } }, skills: {}, agents: {},
  });
  const oldTencentModel = process.env.TENCENT_MODEL;
  try {
    process.env.TENCENT_MODEL = "configured-tencent-default";
    assert.deepEqual(resolveAgentSelection(base, switchedProvider, "unknown", "unknown"), {
      profile: "balanced", provider: "tencent", model: "configured-tencent-default", timeoutMs: 20_000,
    });
  } finally {
    if (oldTencentModel === undefined) delete process.env.TENCENT_MODEL;
    else process.env.TENCENT_MODEL = oldTencentModel;
  }
});

test("model routing rejects invalid providers, missing profiles and unsafe limits", () => {
  assert.throws(() => validateAgentRouting({ ...DEFAULT_AGENT_ROUTING, defaultProfile: "missing" }), /defaultProfile/);
  assert.throws(() => validateAgentRouting({
    ...DEFAULT_AGENT_ROUTING,
    profiles: { balanced: { provider: "unknown" } },
    defaultProfile: "balanced",
  }), /provider/);
  assert.throws(() => validateAgentRouting({
    ...DEFAULT_AGENT_ROUTING, maxParallelAgents: 100,
  }), /maxParallelAgents/);
});
