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
    await writeFile(join(root, "INTENT.md"), "Desired outcome: improve reliability\nclientSecret: do-not-send-intent-secret\n");
    await writeFile(join(root, "PREFLIGHT.md"), "Approved boundary: whole application\nAuthorization: Bearer do-not-send-preflight-token\n");
    const snapshot = await scanRepository(root);
    const ast = await analyzeRepositoryAst(root, snapshot);
    const graph = buildEntityGraph(snapshot, ast);
    const provider = new RecordingProvider();
    const assessment = await createAssessment(root, snapshot, ast, graph,
      "Workflow skill instructions", "Assessment skill instructions", provider, config);
    assert.match(assessment, /Reviewable proposal/);
    assert.equal(provider.requests.length, 5); // four isolated specialists plus synthesis
    assert.match(provider.requests[0]!.prompt, /Architecture and module-boundary analyst/);
    assert.match(provider.requests[1]!.prompt, /Dependency and data-flow analyst/);
    assert.match(provider.requests[2]!.prompt, /Business and data-boundary analyst/);
    assert.match(provider.requests[3]!.prompt, /risk challenger/i);
    assert.match(provider.requests[4]!.prompt, /Synthesize the isolated specialist memos/);
    assert.match(provider.requests[4]!.prompt, /Specialist memos/);
    assert.ok(provider.requests[0]!.prompt.includes("package.json"));
    assert.ok(provider.requests[0]!.prompt.includes("Workflow skill instructions"));
    const assessmentPayloads = provider.requests.slice(0, 5)
      .map((request) => request.prompt + "\\n" + request.systemPrompt).join("\\n");
    assert.match(assessmentPayloads, /\\[REDACTED\\]/);
    assert.doesNotMatch(assessmentPayloads,
      /do-not-send-intent-secret|do-not-send-preflight-token|never-send-this-value/);
    assert.equal(provider.requests[0]!.model, "unit-test-model");
    assert.equal(provider.requests[0]!.cwd, root);

    const plan = await createMigrationPlan(root, snapshot, ast, graph, assessment,
      "Workflow skill instructions", "Planning skill instructions", provider, config);
    assert.match(plan, /Reviewable proposal/);
    assert.equal(provider.requests.length, 9); // three isolated planning specialists plus synthesis
    assert.match(provider.requests[5]!.prompt, /Migration sequencing and work-package planner/);
    assert.match(provider.requests[6]!.prompt, /Equivalence and verification designer/);
    assert.match(provider.requests[8]!.prompt, /Planning skill instructions|Specialist memos/i);
    assert.match(provider.requests[8]!.prompt, /codemod/i);
    assert.match(provider.requests[8]!.prompt, /not sequence the full estate/i);
    assert.doesNotMatch(provider.requests.slice(5).map((request) => request.prompt).join("\n"),
      /do-not-send-intent-secret|do-not-send-preflight-token/);
  } finally { await rm(root, { recursive: true, force: true }); }
});


test("assessment labels truncated inventory and AST evidence as preliminary coverage", async () => {
  const root = await mkdtemp(join(tmpdir(), "legacy-modernization-partial-"));
  try {
    await writeFile(join(root, "README.md"), "# Partial system\n");
    await writeFile(join(root, "entry.ts"), "export function start() { return true; }\n");
    const snapshot = await scanRepository(root);
    const ast = await analyzeRepositoryAst(root, snapshot);
    const graph = buildEntityGraph(snapshot, ast);
    const partialSnapshot = { ...snapshot, totalFiles: 3_500, truncated: true };
    const partialAst = { ...ast, candidateFiles: 2_600, analyzedFiles: 2_000, truncated: true };
    const provider = new RecordingProvider();
    await createAssessment(root, partialSnapshot, partialAst, graph,
      "Workflow skill instructions", "Assessment skill instructions", provider, config);
    assert.equal(provider.requests.length, 5);
    const prompt = provider.requests[4]!.prompt;
    assert.match(prompt, /"truncated": true/);
    assert.match(prompt, /"omitted": 600/);
    assert.match(prompt, /preliminary/);
    assert.match(prompt, /unknown, not evidence of absence/);
  } finally { await rm(root, { recursive: true, force: true }); }
});
