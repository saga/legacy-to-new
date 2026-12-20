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
