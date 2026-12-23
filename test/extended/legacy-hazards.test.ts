import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { scanRepository } from "../../src/discovery/scanner.js";
import type { AstSnapshot } from "../../src/discovery/ast.js";
import { buildEntityGraph } from "../../src/discovery/entity-graph.js";
import { buildCodeEvidenceGraph } from "../../src/discovery/evidence-graph.js";
import { analyzeLegacyHazards, verifyLegacyHazards } from "../../src/modernization/legacy-hazards.js";
import { initializeArtifactLayout, readArtifact, writeArtifact } from "../../src/storage/artifacts.js";

test("legacy hazard audit detects macro/config branches, stale docs, maintenance markers and duplicate sources", async () => {
  const root = await mkdtemp(join(tmpdir(), "legacy-hazards-"));
  try {
    await mkdir(join(root, "src"), { recursive: true });
    const source = [
      "#if 0",
      "void disabledFeature() {}",
      "#endif",
      "#ifdef FEATURE_FLAG",
      "void configuredFeature() {}",
      "#ifndef FEATURE_FLAG",
      "void impossibleNestedFeature() {}",
      "#endif",
      "#endif",
      "#ifdef CUSTOMER_VARIANT",
      "void customerFeature() {}",
      "#endif",
      "#ifdef OLD_FEATURE",
      "void disabledByBuildProfile() {}",
      "#endif",
      "int main() { return 0; }",
      "// TODO: remove temporary compatibility branch after rollout",
      "",
    ].join("\n");
    await writeFile(join(root, "src", "main.cpp"), source);
    await writeFile(join(root, "src", "replica.cpp"), source);
    const orphanSource = "static void orphanedInternalFunction() {}\n";
    await writeFile(join(root, "src", "orphan.cpp"), orphanSource);
    const tick = String.fromCharCode(96);
    await writeFile(join(root, "README.md"), [
      "# System notes",
      "",
      "The old entry point was " + tick + "LegacyGone()" + tick + ".",
      "",
      "[Old API details](./old-api.md)",
      "",
    ].join("\n"));
    await writeFile(join(root, "compile_commands.json"), JSON.stringify([{
      directory: root,
      file: "src/main.cpp",
      arguments: ["clang++", "-DFEATURE_FLAG=1", "-UOLD_FEATURE", "-c", "src/main.cpp"],
    }]));
    await initializeArtifactLayout(root);
    const snapshot = await scanRepository(root, 1_000, 24);
    const functionLine = 1;
    const ast: AstSnapshot = {
      schemaVersion: 1,
      generatedAt: "2026-12-20T00:00:00.000Z",
      generator: "tree-sitter-wasm",
      candidateFiles: 3,
      analyzedFiles: 3,
      parsedFiles: 3,
      truncated: false,
      parserCounts: { "tree-sitter": 3 },
      unsupportedExtensions: [],
      coverage: {
        status: "complete", discoveredSourceFiles: 3, supportedSourceFiles: 3,
        analyzedFiles: 3, parsedFiles: 3, unsupportedFiles: 0, unsupportedByExtension: {},
        syntaxErrorFiles: 0, parserErrorFiles: 0, truncatedFiles: 0,
      },
      files: ["src/main.cpp", "src/replica.cpp", "src/orphan.cpp"].map((path) => ({
        path, parser: "tree-sitter", language: "cpp", status: "parsed",
        symbols: path.endsWith("orphan.cpp") ? [{
          name: "orphanedInternalFunction", kind: "function",
          qualifiedName: "orphanedInternalFunction", startLine: functionLine, endLine: functionLine,
        }] : [],
        imports: [], calls: [], diagnostics: [],
      })),
    };
    const entities = buildEntityGraph(snapshot, ast);
    await writeArtifact(root, "discovery.json", JSON.stringify(snapshot));
    await writeArtifact(root, "ast.json", JSON.stringify(ast));
    await writeArtifact(root, "entities.json", JSON.stringify(entities));
    const codeEvidenceGraph = buildCodeEvidenceGraph(entities);
    await writeArtifact(root, "code-evidence-graph.json", JSON.stringify(codeEvidenceGraph));
    await writeArtifact(root, "PREFLIGHT.md", "**固定源码版本（commit / tag）：** legacy-r1\n");

    const report = await analyzeLegacyHazards(root, snapshot, ast, codeEvidenceGraph);
    assert.ok(report.findings.some((item) => item.rule === "literal-disabled-branch"));
    assert.ok(report.findings.some((item) => item.rule === "inactive-build-profile-branch"));
    assert.ok(report.findings.some((item) => item.rule === "contradictory-macro-branch"));
    assert.ok(report.findings.some((item) => item.rule === "configuration-dependent-branch"));
    assert.ok(report.findings.some((item) => item.rule === "unreferenced-internal-symbol"));
    assert.ok(report.findings.some((item) => item.rule === "unreferenced-module-candidate"));
    assert.ok(report.findings.some((item) => item.rule === "broken-document-link"));
    assert.ok(report.findings.some((item) => item.rule === "stale-code-reference"));
    assert.ok(report.findings.some((item) => item.rule === "maintenance-marker"));
    assert.ok(report.findings.some((item) => item.rule === "identical-source-files"));
    assert.equal(report.sourceRevision, "legacy-r1");
    assert.equal(report.coverage.compileDatabaseEntries, 1);
    assert.ok(await readArtifact(root, "LEGACY_HAZARDS.md"));
    await verifyLegacyHazards(root);

    await writeFile(join(root, "src", "main.cpp"), source + "// changed\n");
    await assert.rejects(verifyLegacyHazards(root));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
