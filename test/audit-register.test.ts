import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { initializeArtifactLayout, readArtifact, writeArtifact } from "../src/storage/artifacts.js";
import { assertHighRiskDisposition, refreshBehaviorAuditRegisters, recordAuditDecision, recordAuditDecisions } from "../src/modernization/audit-register.js";

test("business evidence generates reviewable risk and uncertainty registers", async () => {
  const root = await mkdtemp(join(tmpdir(), "legacy-audit-register-"));
  try {
    await initializeArtifactLayout(root);
    await writeArtifact(root, "BUSINESS_TRACEABILITY.json", JSON.stringify({
      sourceRevision: "abc123",
      analysisFingerprint: "f".repeat(64),
      inventory: { totalFiles: 2 },
      businessItems: [{
        id: "RULE-01", kind: "calculation", title: "Interest calculation",
        description: "Interest is calculated using legacy rounding.",
        status: "inferred", sourceRefs: [{ path: "src/interest.cbl", evidenceType: "code", startLine: 10 }],
        openQuestions: ["Is rounding performed before or after aggregation?"],
      }, {
        id: "RULE-02", kind: "rule", title: "Account status", description: "Conflicting status descriptions.",
        status: "conflict", sourceRefs: [{ path: "src/account.cbl", evidenceType: "document" }],
        openQuestions: [],
      }],
      sourceFiles: [
        { path: "src/unknown.cbl", mappingStatus: "unknown", businessItemIds: [], note: "Not mapped" },
      ],
    }));
    await writeArtifact(root, "BUSINESS_ARTIFACTS.json", JSON.stringify({
      sourceRevision: "abc123",
      analysisFingerprint: "f".repeat(64),
      coverage: { status: "partial", inventoryTruncated: true },
    }));
    const first = await refreshBehaviorAuditRegisters(root);
    assert.ok(first.risks >= 3);
    assert.ok(first.uncertainties >= 3);
    const risks = JSON.parse((await readArtifact(root, "RISK_REGISTER.json"))!) as { entries: Array<{id:string;status:string}> };
    const highRisks = risks.entries.filter((item) => {
      const full = item as typeof item & { severity?: string };
      return full.severity === "high" || full.severity === "critical";
    });
    await assert.rejects(assertHighRiskDisposition(root), /风险没有责任人处置/);
    for (const highRisk of highRisks) {
      await recordAuditDecision(root, "risk", highRisk.id, "accepted", "architect", "Preserve current behavior; track separately.");
    }
    await assertHighRiskDisposition(root);
    const risk = highRisks[0]!;
    const second = await refreshBehaviorAuditRegisters(root);
    const refreshed = JSON.parse((await readArtifact(root, "RISK_REGISTER.json"))!) as { entries: Array<{id:string;status:string;decision?:string;history:unknown[]}> };
    const same = refreshed.entries.find((item) => item.id === risk.id)!;
    assert.equal(same.status, "accepted");
    assert.equal(same.decision, "Preserve current behavior; track separately.");
    assert.ok(second.risks >= first.risks);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("differential behavior findings enter risk registers and evidence changes revoke prior disposition", async () => {
  const root = await mkdtemp(join(tmpdir(), "legacy-audit-differential-"));
  try {
    await initializeArtifactLayout(root);
    await writeArtifact(root, "BUSINESS_TRACEABILITY.json", JSON.stringify({
      sourceRevision: "legacy-r1", analysisFingerprint: "f".repeat(64),
      inventory: { totalFiles: 1 }, businessItems: [], sourceFiles: [],
    }));
    await writeArtifact(root, "BUSINESS_ARTIFACTS.json", JSON.stringify({
      sourceRevision: "legacy-r1", analysisFingerprint: "f".repeat(64),
      coverage: { status: "complete", inventoryTruncated: false },
    }));
    const comparison = {
      phase: "phase-a", baselineRunId: "old-run", candidateRunId: "new-run-1",
      cases: [{ scenarioId: "interest", caseId: "case-1", status: "changed" }],
    };
    await writeArtifact(root, "BEHAVIOR_COMPARISON_PHASE_A.json", JSON.stringify(comparison));
    await refreshBehaviorAuditRegisters(root);
    let risks = JSON.parse((await readArtifact(root, "RISK_REGISTER.json"))!) as {
      entries: Array<{id:string;category:string;status:string;severity:string}>;
    };
    const diff = risks.entries.find((item) => item.category === "behavior-differential");
    assert.ok(diff);
    assert.equal(diff.severity, "high");
    await recordAuditDecision(root, "risk", diff.id, "accepted", "architect", "Preserve and investigate separately.");
    comparison.candidateRunId = "new-run-2";
    await writeArtifact(root, "BEHAVIOR_COMPARISON_PHASE_A.json", JSON.stringify(comparison));
    await refreshBehaviorAuditRegisters(root);
    risks = JSON.parse((await readArtifact(root, "RISK_REGISTER.json"))!) as typeof risks;
    const refreshed = risks.entries.find((item) => item.id === diff.id)!;
    assert.equal(refreshed.status, "open");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("Business Function 删除、未解析和超长候选进入风险登记，并在后续分析中保留处置", async () => {
  const root = await mkdtemp(join(tmpdir(), "legacy-audit-business-functions-"));
  try {
    await initializeArtifactLayout(root);
    const writeTrace = async (analysisFingerprint: string, candidates: boolean): Promise<void> => {
      await writeArtifact(root, "BUSINESS_TRACEABILITY.json", JSON.stringify({
        sourceRevision: "r1", analysisFingerprint,
        inventory: { totalFiles: 2 }, businessItems: [], sourceFiles: [],
        businessFunctionExtraction: {
          stats: { status: candidates ? "partial" : "complete" },
          units: candidates ? [{
            id: "BF-111111111111111111",
            path: "src/large.cbl",
            kind: "module",
            status: "skipped-large",
          }] : [],
          removedUnits: candidates ? [{
            id: "BF-222222222222222222",
            path: "src/old-interest.cbl",
            symbol: "CALCULATE-INTEREST",
            reason: "原函数 ID 在当前 AST 清单中不存在。",
          }] : [],
          unresolvedPreviousUnits: candidates ? [{
            id: "BF-333333333333333333",
            path: "src/unknown.cbl",
            symbol: "POST-INTEREST",
            reason: "当前 AST 文件解析失败，无法确认该过程是否仍存在。",
          }] : [],
        },
      }));
    };
    await writeArtifact(root, "BUSINESS_ARTIFACTS.json", JSON.stringify({
      sourceRevision: "r1", analysisFingerprint: "a".repeat(64),
      coverage: { status: "partial", inventoryTruncated: false },
    }));
    await writeTrace("a".repeat(64), true);
    await refreshBehaviorAuditRegisters(root);

    const first = JSON.parse((await readArtifact(root, "RISK_REGISTER.json"))!) as {
      entries: Array<{ id: string; category: string; severity: string; status: string }>;
    };
    const candidates = first.entries.filter((item) => item.category.startsWith("business-function-"));
    assert.equal(candidates.length, 3);
    assert.ok(candidates.every((item) => item.severity === "high"));
    await assert.rejects(assertHighRiskDisposition(root), /风险没有责任人处置/);
    const allHighRisks = first.entries.filter((item) => item.severity === "high" || item.severity === "critical");
    for (const candidate of allHighRisks) {
      await recordAuditDecision(root, "risk", candidate.id, "accepted", "architect",
        "Candidate checked; preserve compatibility and retain this audit record.");
    }

    await writeTrace("b".repeat(64), false);
    await writeArtifact(root, "BUSINESS_ARTIFACTS.json", JSON.stringify({
      sourceRevision: "r1", analysisFingerprint: "b".repeat(64),
      coverage: { status: "complete", inventoryTruncated: false },
    }));
    await refreshBehaviorAuditRegisters(root);
    const second = JSON.parse((await readArtifact(root, "RISK_REGISTER.json"))!) as {
      entries: Array<{ id: string; category: string; severity: string; status: string; sourceNoLongerDetected?: boolean }>;
    };
    for (const candidate of candidates) {
      const retained = second.entries.find((item) => item.id === candidate.id);
      assert.ok(retained, "candidate must not disappear when a later model pass omits it");
      assert.equal(retained.status, "accepted");
      assert.equal(retained.sourceNoLongerDetected, true);
    }
    await assertHighRiskDisposition(root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});


test("缺少运行时证据按模块聚合，旧逐 Claim 风险进入保留历史的归档区", async () => {
  const root = await mkdtemp(join(tmpdir(), "legacy-audit-module-aggregation-"));
  try {
    await initializeArtifactLayout(root);
    await writeArtifact(root, "RISK_REGISTER.json", JSON.stringify({
      schemaVersion: 1,
      generatedAt: "2026-12-19T00:00:00.000Z",
      summary: { total: 1, open: 0, criticalOrHigh: 0 },
      entries: [{
        id: "risk-legacy-item",
        category: "production-baseline-gap",
        title: "旧版单条基线缺口",
        severity: "medium",
        status: "accepted",
        disposition: "accepted",
        evidenceFingerprint: "a".repeat(64),
        relatedBusinessItemIds: ["CLAIM-OLD"],
        decision: "保留原行为",
        decisionBy: "architect",
        history: [{ at: "2026-12-19T00:00:00.000Z", event: "human-disposition" }],
      }],
    }));
    await writeArtifact(root, "BUSINESS_TRACEABILITY.json", JSON.stringify({
      sourceRevision: "r1",
      analysisFingerprint: "b".repeat(64),
      inventory: { totalFiles: 3 },
      businessItems: [
        { id: "CLAIM-A", kind: "rule", title: "A", description: "A rule", status: "documented",
          sourceRefs: [{ path: "app/cbl/A.cbl", evidenceType: "code" }], openQuestions: [] },
        { id: "CLAIM-B", kind: "process", title: "B", description: "A process", status: "documented",
          sourceRefs: [{ path: "app/cbl/B.cbl", evidenceType: "code" }], openQuestions: [] },
        { id: "CLAIM-C", kind: "calculation", title: "C", description: "A calculation", status: "documented",
          sourceRefs: [{ path: "app/jcl/C.jcl", evidenceType: "code" }], openQuestions: [] },
      ],
      sourceFiles: [],
    }));
    await writeArtifact(root, "BUSINESS_ARTIFACTS.json", JSON.stringify({
      sourceRevision: "r1", analysisFingerprint: "b".repeat(64),
      coverage: { status: "complete", inventoryTruncated: false },
    }));
    await refreshBehaviorAuditRegisters(root);
    const register = JSON.parse((await readArtifact(root, "RISK_REGISTER.json"))!) as {
      entries: Array<{ id: string; category: string; relatedBusinessItemIds: string[] }>;
      archivedEntries: Array<{ id: string; status: string; history: unknown[]; decision?: string }>;
    };
    const aggregate = register.entries.filter((entry) => entry.category === "production-baseline-gap-module");
    assert.equal(aggregate.length, 2);
    assert.deepEqual(aggregate.map((entry) => entry.relatedBusinessItemIds.length).sort(), [1, 2]);
    assert.deepEqual(aggregate.flatMap((entry) => entry.relatedBusinessItemIds).sort(),
      ["CLAIM-A", "CLAIM-B", "CLAIM-C"]);
    assert.ok(!register.entries.some((entry) => entry.id === "risk-legacy-item"));
    const archived = register.archivedEntries.find((entry) => entry.id === "risk-legacy-item");
    assert.ok(archived);
    assert.equal(archived.status, "accepted");
    assert.equal(archived.decision, "保留原行为");
    assert.equal(archived.history.length, 2);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("批量风险处置先验证全部 ID，并逐项追加 history 与审计事件", async () => {
  const root = await mkdtemp(join(tmpdir(), "legacy-audit-batch-"));
  try {
    await initializeArtifactLayout(root);
    const initial = JSON.stringify({
      schemaVersion: 1,
      generatedAt: "2026-12-20T00:00:00.000Z",
      summary: { total: 2, open: 2, criticalOrHigh: 2 },
      entries: ["risk-a", "risk-b"].map((id) => ({
        id, category: "test", title: id, severity: "high", status: "open",
        disposition: "unreviewed", evidenceFingerprint: id.padEnd(64, "a"), history: [],
      })),
    });
    await writeArtifact(root, "RISK_REGISTER.json", initial);
    await assert.rejects(
      recordAuditDecisions(root, "risk", ["risk-a", "missing"], "accepted", "architect", "统一处置理由"),
      /本次没有修改任何记录/,
    );
    assert.equal(await readArtifact(root, "RISK_REGISTER.json"), initial);

    await recordAuditDecisions(root, "risk", ["risk-a", "risk-b"], "accepted", "architect", "逐项保留并监控");
    const updated = JSON.parse((await readArtifact(root, "RISK_REGISTER.json"))!) as {
      entries: Array<{ id: string; status: string; decisionBy: string; history: Array<{event:string}> }>;
    };
    assert.ok(updated.entries.every((entry) => entry.status === "accepted" &&
      entry.decisionBy === "architect" && entry.history.at(-1)?.event === "human-batch-disposition"));
    const audit = await readArtifact(root, "AUDIT_TRAIL.jsonl");
    assert.equal((audit ?? "").trim().split("\\n").length, 2);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
