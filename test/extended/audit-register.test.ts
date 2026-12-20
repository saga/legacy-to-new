import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { initializeArtifactLayout, readArtifact, writeArtifact } from "../../src/storage/artifacts.js";
import { assertHighRiskDisposition, refreshBehaviorAuditRegisters, recordAuditDecision } from "../../src/modernization/audit-register.js";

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
