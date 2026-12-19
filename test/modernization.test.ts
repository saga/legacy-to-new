import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import type { AgentProvider, TextGenerationRequest, TextGenerationResult } from "../src/agents/types.js";
import type { AppConfig } from "../src/config.js";
import { scanRepository } from "../src/discovery/scanner.js";
import { createAssessment, createMigrationPlan } from "../src/modernization/service.js";

class RecordingProvider implements AgentProvider {
  readonly id = "copilot" as const;
  requests: TextGenerationRequest[] = [];

  async generateText(request: TextGenerationRequest): Promise<TextGenerationResult> {
    this.requests.push(request);
    return {
      text: "## Reviewable proposal\n\nEvidence: package.json",
      provider: this.id,
      model: request.model,
      durationMs: 1,
    };
  }
}

const config: AppConfig = {
  provider: "copilot",
  model: "unit-test-model",
  timeoutMs: 10_000,
};

test("assessment and planning use provider-neutral requests with redacted, bounded evidence", async () => {
  const root = await mkdtemp(join(tmpdir(), "legacy-modernization-"));
  try {
    await mkdir(join(root, "src"), { recursive: true });
    await writeFile(join(root, "README.md"), "# Legacy system\nA small application.\n");
    await writeFile(join(root, "package.json"), JSON.stringify({
      name: "legacy-example",
      apiKey: "never-send-this-value",
    }, null, 2));
    await writeFile(join(root, "src", "main.ts"), "export const start = () => true;\n");

    const snapshot = await scanRepository(root);
    const provider = new RecordingProvider();
    const assessment = await createAssessment(root, snapshot, provider, config);

    assert.match(assessment, /Reviewable proposal/);
    assert.equal(provider.requests.length, 1);
    assert.match(provider.requests[0]!.prompt, /package\.json/);
    assert.match(provider.requests[0]!.prompt, /\[REDACTED\]/);
    assert.doesNotMatch(provider.requests[0]!.prompt, /never-send-this-value/);
    assert.equal(provider.requests[0]!.model, "unit-test-model");
    assert.equal(provider.requests[0]!.cwd, root);

    const plan = await createMigrationPlan(root, snapshot, assessment, provider, config);
    assert.match(plan, /Reviewable proposal/);
    assert.equal(provider.requests.length, 2);
    assert.match(provider.requests[1]!.prompt, /Readiness Gate/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
