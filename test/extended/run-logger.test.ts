import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { RunLogger } from "../../src/observability/run-logger.js";
import { readWorkspaceFile } from "../../src/storage/artifacts.js";

test("run logger writes correlated JSONL events without storing prompts or secrets", async () => {
  const root = await mkdtemp(join(tmpdir(), "legacy-run-log-"));
  try {
    const logger = new RunLogger(root, { command: "assess", workflowVersion: 2 });
    await logger.emit("agent.request.started", {
      prompt: "this raw prompt must not be persisted",
      accessToken: "token-must-not-be-logged",
      refresh_token: "refresh-token-must-not-be-logged",
      inputRefs: [".legacy-modernization/ast.json"],
      provider: "copilot", model: "opus",
    });
    await logger.emit("agent.request.failed", {
      error: { message: "Bearer super-secret-value (proxy: http_proxy=http://127.0.0.1:9) (auth-type:cli-external-link,token-length:10)" },
    }, "error");
    await logger.emit("agent.request.completed", { requestId: undefined, usage: { reportedByProvider: false } });
    await logger.flush();
    const text = await readWorkspaceFile(root, logger.path);
    const records = text!.trim().split("\n").map((line) => JSON.parse(line) as Record<string, unknown>);
    assert.equal(records.length, 3);
    assert.equal(records[0]!.traceId, logger.traceId);
    assert.equal(records[0]!.correlationId, logger.traceId);
    assert.equal(records[0]!.sequence, 1);
    assert.equal(records[0]!.command, "assess");
    assert.equal(records[0]!.workflowVersion, 2);
    assert.equal((records[0]!.prompt as string), "[OMITTED]");
    assert.equal(records[2]!.requestId, undefined);
    assert.doesNotMatch(text!, /this raw prompt must not be persisted|super-secret-value|token-must-not-be-logged|refresh-token-must-not-be-logged|127\.0\.0\.1:9|token-length/);
    assert.match(text!, /已遮蔽/);
  } finally { await rm(root, { recursive: true, force: true }); }
});
