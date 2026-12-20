import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULT_AGENT_ROUTING, resolveAgentSelection } from "../src/agents/routing.js";

test("semantic pre-analysis is routed to the configurable economy profile", () => {
  const selection = resolveAgentSelection(
    { provider: "copilot", model: "auto", timeoutMs: 60_000 },
    DEFAULT_AGENT_ROUTING,
    "semantic-pre-analysis",
    "semantic.pre-analysis",
  );
  assert.equal(selection.profile, "economy");
  assert.equal(selection.provider, "copilot");
  assert.equal(selection.model, "auto");
});
