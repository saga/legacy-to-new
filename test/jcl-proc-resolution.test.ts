import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { scanRepository } from "../src/discovery/scanner.js";
import { buildSemanticGraph } from "../src/semantic/graph.js";
import type { AstSnapshot } from "../src/discovery/ast.js";

const emptyAst: AstSnapshot = {
  schemaVersion: 1,
  generatedAt: "2026-12-23T00:00:00.000Z",
  generator: "tree-sitter-wasm",
  candidateFiles: 0,
  analyzedFiles: 0,
  parsedFiles: 0,
  truncated: false,
  parserCounts: {},
  unsupportedExtensions: [],
  files: [],
};

test("JCL EXEC PROC 与裸 EXEC procname 绑定唯一仓库定义，缺失和重复定义保留歧义", async () => {
  const root = await mkdtemp(join(tmpdir(), "legacy-jcl-proc-resolution-"));
  try {
    await mkdir(join(root, "jobs"), { recursive: true });
    await mkdir(join(root, "proclib"), { recursive: true });

    await writeFile(join(root, "jobs", "driver.jcl"), [
      "//BILLJOB JOB (ACCT),'BILLING'",
      "//STEP1 EXEC PAYPROC",
      "//STEP2 EXEC PROC=REFUND,MODE=FAST",
      "//STEP3 EXEC MISSINGP",
      "//STEP4 EXEC DUPROC",
      "//STEP5 EXEC MAINPROC",
      "",
    ].join("\n"));

    await writeFile(join(root, "proclib", "payproc.prc"), [
      "//PAYPROC PROC",
      "//STEP EXEC PGM=PAYMENT",
      "//PEND PEND",
      "",
    ].join("\n"));
    await writeFile(join(root, "proclib", "refund.prc"), [
      "//REFUND PROC",
      "//STEP EXEC PGM=REFUNDPGM",
      "//PEND PEND",
      "",
    ].join("\n"));
    await writeFile(join(root, "proclib", "dup-a.prc"), [
      "//DUPROC PROC",
      "//STEP EXEC PGM=DUPA",
      "//PEND PEND",
      "",
    ].join("\n"));
    await writeFile(join(root, "proclib", "mainproc.prc"), [
      "//MAINPROC PROC",
      "//SUBSTEP EXEC PROC=SUBPROC",
      "//PEND PEND",
      "",
    ].join("\n"));
    await writeFile(join(root, "proclib", "subproc.prc"), [
      "//SUBPROC PROC",
      "//STEP EXEC PGM=WORKER",
      "//PEND PEND",
      "",
    ].join("\n"));
    await writeFile(join(root, "proclib", "dup-b.prc"), [
      "//DUPROC PROC",
      "//STEP EXEC PGM=DUPB",
      "//PEND PEND",
      "",
    ].join("\n"));

    const snapshot = await scanRepository(root);
    const graph = await buildSemanticGraph(root, snapshot, emptyAst);
    const node = (kind: string, name: string) =>
      graph.nodes.find((item) => item.kind === kind && item.name.toUpperCase() === name.toUpperCase());
    const billJob = node("job", "BILLJOB");
    const payProc = node("job", "PAYPROC");
    const refundProc = node("job", "REFUND");
    const paymentProgram = node("program", "PAYMENT");
    const refundProgram = node("program", "REFUNDPGM");
    const mainProc = node("job", "MAINPROC");
    const subProc = node("job", "SUBPROC");
    const worker = node("program", "WORKER");
    assert.ok(billJob && payProc && refundProc && paymentProgram && refundProgram && mainProc && subProc && worker);

    const hasEdge = (from: string, to: string) =>
      graph.edges.some((edge) => edge.source === from && edge.target === to &&
        edge.type === "invokes" && edge.evidence.kind === "jcl");
    assert.ok(hasEdge(billJob.id, payProc.id), "裸 EXEC procname 应解析到唯一 PROC");
    assert.ok(hasEdge(billJob.id, refundProc.id), "EXEC PROC= 应解析到唯一 PROC");
    assert.ok(hasEdge(payProc.id, paymentProgram.id), "PROC 定义中的 EXEC PGM 应保留");
    assert.ok(hasEdge(refundProc.id, refundProgram.id), "第二个 PROC 的执行步骤应保留");
    assert.ok(hasEdge(billJob.id, mainProc.id), "JOB 到第一层 PROC 应建立关系");
    assert.ok(hasEdge(mainProc.id, subProc.id), "PROC 内的 EXEC PROC 应建立嵌套关系");
    assert.ok(hasEdge(subProc.id, worker.id), "嵌套 PROC 内的 EXEC PGM 应保留");

    const override = graph.unresolved.find((item) => item.category === "jcl-proc-parameter-override");
    assert.ok(override);
    assert.equal(override.resolution, "unresolved");
    assert.equal(override.confidence, "low");
    assert.equal(override.path, "jobs/driver.jcl");
    assert.equal(override.line, 3);
    assert.match(override.detail, /MODE=FAST/);

    const missing = graph.unresolved.find((item) => item.category === "jcl-proc-not-found");
    assert.ok(missing);
    assert.equal(missing.resolution, "unresolved");
    assert.equal(missing.confidence, "low");
    assert.equal(missing.path, "jobs/driver.jcl");
    assert.equal(missing.line, 4);

    const ambiguous = graph.unresolved.find((item) => item.category === "ambiguous-jcl-proc");
    assert.ok(ambiguous);
    assert.equal(ambiguous.resolution, "ambiguous");
    assert.equal(ambiguous.confidence, "low");
    assert.deepEqual(ambiguous.candidateTargets, [
      "proclib/dup-a.prc:1",
      "proclib/dup-b.prc:1",
    ]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
