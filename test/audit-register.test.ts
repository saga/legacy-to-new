import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { initializeArtifactLayout, readArtifact, writeArtifact } from "../src/storage/artifacts.js";
import { assertHighRiskDisposition, refreshBehaviorAuditRegisters, recordAuditDecision } from "../src/modernization/audit-register.js";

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

test("legacy hazard candidates are added to review registers and evidence refresh reopens decisions", async () => {
  const root = await mkdtemp(join(tmpdir(), "legacy-audit-hazards-"));
  try {
    await initializeArtifactLayout(root);
    await writeArtifact(root, "BUSINESS_TRACEABILITY.json", JSON.stringify({
      sourceRevision: "r1", analysisFingerprint: "1".repeat(64),
      inventory: { totalFiles: 1 }, businessItems: [], sourceFiles: [],
    }));
    await writeArtifact(root, "BUSINESS_ARTIFACTS.json", JSON.stringify({
      sourceRevision: "r1", analysisFingerprint: "1".repeat(64),
      coverage: { status: "complete", inventoryTruncated: false },
    }));
    const report = {
      findings: [{
        id: "hazard-001", category: "unreferenced-symbol", rule: "unreferenced-internal-symbol",
        severity: "low", title: "Possible unused internal function",
        description: "Candidate only; dynamic registration is not checked.",
        evidence: [{ path: "src/main.cpp", startLine: 42, detail: "No static call edge." }],
        recommendedVerification: "Check macros, function pointers and runtime registration.",
      }],
    };
    await writeArtifact(root, "LEGACY_HAZARDS.json", JSON.stringify(report));
    await refreshBehaviorAuditRegisters(root);
    let risks = JSON.parse((await readArtifact(root, "RISK_REGISTER.json"))!) as {
      entries: Array<{id:string;category:string;status:string;title:string}>;
    };
    const risk = risks.entries.find((item) => item.category === "legacy-unreferenced-symbol");
    assert.ok(risk);
    await recordAuditDecision(root, "risk", risk.id, "accepted", "architect", "Preserve pending link-time proof.");
    report.findings[0]!.description = "Updated candidate detail; still not proven dead.";
    await writeArtifact(root, "LEGACY_HAZARDS.json", JSON.stringify(report));
    await refreshBehaviorAuditRegisters(root);
    risks = JSON.parse((await readArtifact(root, "RISK_REGISTER.json"))!) as typeof risks;
    assert.equal(risks.entries.find((item) => item.id === risk.id)?.status, "open");
    const uncertainties = JSON.parse((await readArtifact(root, "UNCERTAINTY_REGISTER.json"))!) as {
      entries: Array<{category:string}>;
    };
    assert.ok(uncertainties.entries.some((item) => item.category === "legacy-hazard"));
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
