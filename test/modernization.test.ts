import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import type { AgentProvider, TextGenerationRequest, TextGenerationResult } from "../src/agents/types.js";
import type { AppConfig } from "../src/config.js";
import { analyzeRepositoryAst } from "../src/discovery/ast.js";
import { buildEntityGraph } from "../src/discovery/entity-graph.js";
import { scanRepository } from "../src/discovery/scanner.js";
import { createAssessment, createMigrationPlan } from "../src/modernization/service.js";

class RecordingProvider implements AgentProvider {
  readonly id = "copilot" as const;
  requests: TextGenerationRequest[] = [];
  async generateText(request: TextGenerationRequest): Promise<TextGenerationResult> {
    this.requests.push(request);
    return { text: "## Reviewable proposal\n\nEvidence: package.json", provider: this.id,
      model: request.model, durationMs: 1 };
  }
}
const config: AppConfig = { provider: "copilot", model: "unit-test-model", timeoutMs: 10_000 };

test("assessment and planning consume AST/graph evidence and Skill instructions with redacted file excerpts", async () => {
  const root = await mkdtemp(join(tmpdir(), "legacy-modernization-"));
  try {
    await mkdir(join(root, "src"), { recursive: true });
    await writeFile(join(root, "README.md"), "# Legacy system\nA small application.\n");
    await writeFile(join(root, "package.json"), JSON.stringify({ name: "legacy-example", apiKey: "never-send-this-value" }, null, 2));
    await writeFile(join(root, "src", "main.ts"), "export const start = () => true;\n");
    await writeFile(join(root, "INTENT.md"), "Desired outcome: improve reliability\\nclientSecret: do-not-send-intent-secret\\n");
    await writeFile(join(root, "PREFLIGHT.md"), "Approved boundary: whole application\\nAuthorization: Bearer do-not-send-preflight-token\\n");
    const snapshot = await scanRepository(root);
    const ast = await analyzeRepositoryAst(root, snapshot);
    const graph = buildEntityGraph(snapshot, ast);
    const provider = new RecordingProvider();
    const assessment = await createAssessment(root, snapshot, ast, graph,
      "Workflow skill instructions", "Assessment skill instructions", provider, config);
    assert.match(assessment, /Reviewable proposal/);
    assert.equal(provider.requests.length, 1);
    assert.match(provider.requests[0]!.prompt, /package\.json/);
    assert.match(provider.requests[0]!.prompt, /deterministic entity graph/i);
    assert.match(provider.requests[0]!.prompt, /AST analysis/i);
    assert.match(provider.requests[0]!.prompt, /Human engagement intent/);
    assert.match(provider.requests[0]!.prompt, /Human-approved preflight boundary/);
    assert.doesNotMatch(provider.requests[0]!.prompt, /do-not-send-intent-secret|do-not-send-preflight-token/);
    assert.match(provider.requests[0]!.prompt, /Workflow skill instructions/);
    assert.match(provider.requests[0]!.prompt, /\[REDACTED\]/);
    assert.doesNotMatch(provider.requests[0]!.prompt, /never-send-this-value/);
    assert.equal(provider.requests[0]!.model, "unit-test-model");
    assert.equal(provider.requests[0]!.cwd, root);

    const plan = await createMigrationPlan(root, snapshot, ast, graph, assessment,
      "Workflow skill instructions", "Planning skill instructions", provider, config);
    assert.match(plan, /Reviewable proposal/);
    assert.equal(provider.requests.length, 2);
    assert.match(provider.requests[1]!.prompt, /Planning skill instructions/);
    assert.match(provider.requests[1]!.prompt, /codemod/i);
    assert.match(provider.requests[1]!.prompt, /Approved human intent/);
    assert.match(provider.requests[1]!.prompt, /Approved preflight boundary/);
    assert.doesNotMatch(provider.requests[1]!.prompt, /do-not-send-intent-secret|do-not-send-preflight-token/);
  } finally { await rm(root, { recursive: true, force: true }); }
});
