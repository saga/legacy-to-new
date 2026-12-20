import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { initializeArtifactLayout, readArtifact, writeArtifact } from "../../src/storage/artifacts.js";
import {
  approvePreservationException,
  assertPreservationExceptionsSettled,
  proposePreservationException,
  syncPreservationExceptionRegister,
} from "../../src/modernization/preservation-exceptions.js";

function digest(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

test("preservation exceptions are evidence-bound, human-approved and cannot put re-platform into Phase A", async () => {
  const root = await mkdtemp(join(tmpdir(), "legacy-preservation-exception-"));
  try {
    await initializeArtifactLayout(root);
    await mkdir(join(root, "src"), {recursive:true});
    await writeFile(join(root, "src", "rule.cbl"), "CURRENT BEHAVIOR: round down at each row.\n");
    const manifest = JSON.stringify({
      schemaVersion: 1, sourceRevision: "commit-1", generatedAt: new Date().toISOString(),
    });
    await writeArtifact(root, "BUSINESS_ARTIFACTS.json", manifest);
    await syncPreservationExceptionRegister(root, "commit-1", digest(manifest));

    await assert.rejects(proposePreservationException(root, {
      claimId: "CLAIM-ROUNDING", phase: "phase-a", changeKind: "replatform",
      currentBehavior: "Current behavior rounds each row down.",
      proposedBehavior: "Move to a new cloud platform and change interfaces.",
      rationale: "The new platform is easier to operate and maintain.",
      evidencePaths: ["src/rule.cbl"], actor: "architect",
    }), /Phase A 不允许 re-platform/);

    const proposal = await proposePreservationException(root, {
      claimId: "CLAIM-ROUNDING", phase: "phase-a", changeKind: "business-behavior",
      currentBehavior: "Current behavior rounds each row down.",
      proposedBehavior: "Round after aggregation to reduce rounding differences.",
      rationale: "A separate approved change is requested due to a documented financial calculation issue.",
      evidencePaths: ["src/rule.cbl"], riskIds: ["risk-rounding"],
      uncertaintyIds: ["uncertainty-rounding"], actor: "architect",
    });
    await assert.rejects(assertPreservationExceptionsSettled(root), /尚未审批或拒绝/);
    await approvePreservationException(root, proposal.id, "business-owner",
      "The calculation change has been reviewed and separately authorized with downstream reconciliation evidence.");
    await assertPreservationExceptionsSettled(root);

    const raw = JSON.parse((await readArtifact(root, "PRESERVATION_EXCEPTIONS.json"))!) as {
      entries: Array<{id:string;status:string;approval?:{actor:string}}>;
    };
    assert.equal(raw.entries[0]?.status, "approved");
    assert.equal(raw.entries[0]?.approval?.actor, "business-owner");

    await writeFile(join(root, "src", "rule.cbl"), "CURRENT BEHAVIOR: round half up.\n");
    await assert.rejects(assertPreservationExceptionsSettled(root), /证据已变化/);

    const newManifest = JSON.stringify({
      schemaVersion: 1, sourceRevision: "commit-2", generatedAt: new Date().toISOString(),
    });
    await writeArtifact(root, "BUSINESS_ARTIFACTS.json", newManifest);
    await syncPreservationExceptionRegister(root, "commit-2", digest(newManifest));
    const superseded = JSON.parse((await readArtifact(root, "PRESERVATION_EXCEPTIONS.json"))!) as {
      entries: Array<{id:string;status:string;approval?:unknown}>;
    };
    assert.equal(superseded.entries[0]?.status, "superseded");
    assert.equal(superseded.entries[0]?.approval, undefined);
    await assertPreservationExceptionsSettled(root);
  } finally {
    await rm(root, {recursive:true,force:true});
  }
});
