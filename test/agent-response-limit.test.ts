import assert from "node:assert/strict";
import test from "node:test";
import {
  MAX_TEXT_GENERATION_RESPONSE_CHARS,
  TextGenerationResultSchema,
} from "../src/contracts/index.js";

test("all Agent Providers share one bounded TextGenerationResult contract", () => {
  const prefix = {
    provider: "copilot",
    model: "test",
    durationMs: 0,
  };
  assert.equal(TextGenerationResultSchema.safeParse({
    ...prefix, text: "x".repeat(MAX_TEXT_GENERATION_RESPONSE_CHARS),
  }).success, true);
  assert.equal(TextGenerationResultSchema.safeParse({
    ...prefix, text: "x".repeat(MAX_TEXT_GENERATION_RESPONSE_CHARS + 1),
  }).success, false);
});
