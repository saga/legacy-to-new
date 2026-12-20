import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { buildCodeEvidenceGraph } from "../src/discovery/evidence-graph.js";
import { buildSemanticAnalysisQueue } from "../src/discovery/semantic-queue.js";
import { renderSemanticPreAnalysisReview, runSemanticPreAnalysis } from "../src/modernization/semantic-preanalysis.js";
import type { AgentProvider, AgentSelection, TextGenerationRequest, TextGenerationResult } from "../src/agents/types.js";
import type { EntityGraph } from "../src/discovery/entity-graph.js";

function fixtureGraph() {
  const entities: EntityGraph = {
    schemaVersion: 1, generatedAt: "2026-01-01T00:00:00.000Z",
    generator: "deterministic-ast-entity-graph",
    entities: [
      { id: "f", type: "file", name: "src/main.ts", aliases: [], description: "source",
        source: { path: "src/main.ts", parser: "file-inventory" },
        provenance: { method: "manifest", confidence: "high" } },
      { id: "s", type: "symbol", name: "run", aliases: [], description: "function",
        source: { path: "src/main.ts", startLine: 2, endLine: 2, parser: "tree-sitter" },
        provenance: { method: "ast", confidence: "high" } },
      { id: "x", type: "external_reference", name: "entry", aliases: [], description: "call target",
        provenance: { method: "ast", confidence: "medium" } },
    ],
    relations: [{ id: "r", source: "s", target: "x", type: "calls",
      evidence: { path: "src/main.ts", line: 2 }, confidence: "medium" }],
    aliasIndex: {}, stats: { entities: 3, relations: 1, files: 1, symbols: 1, unresolvedImports: 0 },
  };
  return buildCodeEvidenceGraph(entities);
}

const selection: AgentSelection = {
  profile: "economy", provider: "copilot", model: "claude-haiku-test",
  timeoutMs: 30_000, modelSource: "profile",
};

test("semantic pre-analysis validates evidence references and reuses packet cache", async () => {
  const root = await mkdtemp(join(tmpdir(), "legacy-semantic-preanalysis-"));
  try {
    await mkdir(join(root, "src"), { recursive: true });
    await writeFile(join(root, "src", "main.ts"), "const x = 1;\nexport function run() { return entry(); }\n");
    const queue = await buildSemanticAnalysisQueue(root, fixtureGraph());
    let calls = 0;
    const provider: AgentProvider = {
      id: "copilot",
      async generateText(request: TextGenerationRequest): Promise<TextGenerationResult> {
        calls += 1;
        const marker = "Packets:\n";
        const packets = JSON.parse(request.prompt.slice(request.prompt.indexOf(marker) + marker.length)) as Array<{
          id: string; edgeIds: string[]; nodeIds: string[]; provenance: Array<{ path?: string; line?: number }>;
        }>;
        return {
          provider: "copilot", model: selection.model, durationMs: 1,
          text: JSON.stringify({ findings: packets.map((packet) => ({
            packetId: packet.id, assessment: "supported", confidence: "high",
            summary: "静态调用证据与候选目标一致。",
            evidenceNodeIds: packet.nodeIds.slice(0, 1),
            evidenceEdgeIds: packet.edgeIds.slice(0, 1),
            sourceRefs: packet.provenance.filter((item) => item.path && item.line)
              .slice(0, 1).map((item) => ({ path: item.path, line: item.line })),
            openQuestions: [],
          })) }),
          usage: { inputTokens: 120, outputTokens: 30, totalTokens: 150 },
        };
      },
    };
    const first = await runSemanticPreAnalysis(root, queue, provider, selection);
    assert.equal(calls, 1);
    assert.equal(first.coverage.completedPackets, 1);
    assert.equal(first.coverage.escalationCandidates, 0);
    assert.equal(first.usage.inputTokens, 120);
    const review = renderSemanticPreAnalysisReview(queue, first);
    assert.match(review, /需要强模型 \/ Advisor 复核/);
    assert.match(review, /当前没有已分类的升级候选/);
    const second = await runSemanticPreAnalysis(root, queue, provider, selection);
    assert.equal(calls, 1);
    assert.equal(second.coverage.cacheHits, 1);
    assert.equal(second.packets[0]?.finding?.assessment, "supported");
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("semantic pre-analysis rejects model references outside the evidence packet", async () => {
  const root = await mkdtemp(join(tmpdir(), "legacy-semantic-preanalysis-invalid-"));
  try {
    const queue = await buildSemanticAnalysisQueue(root, fixtureGraph());
    const provider: AgentProvider = {
      id: "copilot",
      async generateText(): Promise<TextGenerationResult> {
        return {
          provider: "copilot", model: selection.model, durationMs: 1,
          text: JSON.stringify({ findings: [{
            packetId: queue.packets[0]!.id, assessment: "supported", confidence: "high",
            summary: "invented", evidenceNodeIds: ["not-in-packet"], evidenceEdgeIds: [],
            sourceRefs: [], openQuestions: [],
          }] }),
        };
      },
    };
    const result = await runSemanticPreAnalysis(root, queue, provider, selection);
    assert.equal(result.coverage.failedPackets, 1);
    assert.equal(result.coverage.escalationCandidates, 1);
    assert.equal(result.packets[0]?.requiresStrongReview, true);
    assert.equal(result.packets[0]?.finding, undefined);
  } finally { await rm(root, { recursive: true, force: true }); }
});


test("disabled semantic pre-analysis leaves candidates pending without escalation or model calls", async () => {
  const root = await mkdtemp(join(tmpdir(), "legacy-semantic-preanalysis-disabled-"));
  try {
    const queue = await buildSemanticAnalysisQueue(root, fixtureGraph());
    let calls = 0;
    const provider: AgentProvider = {
      id: "copilot",
      async generateText(): Promise<TextGenerationResult> {
        calls += 1;
        throw new Error("disabled pre-analysis must not call the provider");
      },
    };
    const result = await runSemanticPreAnalysis(root, queue, provider, selection, { enabled: false });
    assert.equal(calls, 0);
    assert.equal(result.status, "disabled");
    assert.equal(result.coverage.skippedPackets, 1);
    assert.equal(result.coverage.escalationCandidates, 0);
    assert.match(renderSemanticPreAnalysisReview(queue, result), /未处理项仍保留/);
  } finally { await rm(root, { recursive: true, force: true }); }
});
