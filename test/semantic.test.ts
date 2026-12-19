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
  generatedAt: "2026-01-01T00:00:00.000Z",
  generator: "tree-sitter-wasm",
  candidateFiles: 0,
  analyzedFiles: 0,
  parsedFiles: 0,
  truncated: false,
  parserCounts: {},
  unsupportedExtensions: [],
  files: [],
};

test("semantic overlay combines static, COBOL/JCL, compiler/LSP, cross-repository and runtime evidence", async () => {
  const root = await mkdtemp(join(tmpdir(), "legacy-semantic-"));
  try {
    await mkdir(join(root, "src"), { recursive: true });
    await mkdir(join(root, ".legacy-modernization", "semantic-evidence"), { recursive: true });

    await writeFile(join(root, "src", "main.cpp"), [
      '#include <fstream>',
      'void run() {',
      '  std::ifstream input("data/in.dat");',
      '  std::ofstream output("data/out.dat");',
      '  producer.publish("orders.created");',
      '  db.execute("SELECT id FROM customers");',
      '}',
      '',
    ].join("\n"));

    await writeFile(join(root, "src", "schema.sql"), [
      "SELECT id FROM customers;",
      "INSERT INTO audit_log (event) VALUES ('created');",
      "UPDATE accounts SET balance = 0;",
    ].join("\n"));

    await writeFile(join(root, "src", "PAYROLL.cbl"), [
      "       IDENTIFICATION DIVISION.",
      "       PROGRAM-ID. PAYROLL.",
      "       DATA DIVISION.",
      "       WORKING-STORAGE SECTION.",
      "       01 WS-SALARY PIC 9(7)V99.",
      "       88 HIGH-SALARY VALUE 100000 THRU 9999999.",
      "       PROCEDURE DIVISION.",
      "       IF HIGH-SALARY",
      "           MOVE 0 TO WS-TAX",
      "       END-IF.",
      "       CALL 'TAXCALC'.",
      "       PERFORM CALCULATE-TAX.",
      "       COPY TAX-COPY.",
      "       EXEC SQL SELECT EMP_ID INTO :WS-EMP FROM EMPLOYEE END-EXEC.",
      "       EXEC CICS LINK PROGRAM('TAXSRV') END-EXEC.",
      "       EXEC CICS WRITEQ TS QUEUE('PAYROLL.Q') END-EXEC.",
    ].join("\n"));

    await writeFile(join(root, "src", "TAX-COPY.cpy"), [
      "       01 TAX-CODE PIC X(3).",
    ].join("\n"));

    await mkdir(join(root, "jobs"), { recursive: true });
    await writeFile(join(root, "jobs", "PAYROLL.jcl"), [
      "//PAYJOB JOB (ACCT),'PAYROLL'",
      "//STEP1 EXEC PGM=PAYROLL",
      "//INPUT DD DSN=PAY.INPUT,DISP=SHR",
      "//OUTPUT DD DSN=PAY.OUTPUT,DISP=NEW",
    ].join("\n"));

    await writeFile(join(root, "CMakeLists.txt"), [
      "cmake_minimum_required(VERSION 3.20)",
      "project(legacy_poc)",
      "find_package(OpenGL REQUIRED)",
      "include(FetchContent)",
      "FetchContent_Declare(legacy_codec GIT_REPOSITORY https://github.com/example/legacy-codec.git)",
    ].join("\n"));

    await writeFile(join(root, "vcpkg.json"), JSON.stringify({
      name: "legacy-poc", version: "1.0.0", dependencies: ["fmt", { name: "zlib" }],
    }, null, 2));
    await writeFile(join(root, ".gitmodules"), [
      '[submodule "vendor/codec"]',
      "path = vendor/codec",
      "url = https://github.com/example/codec.git",
    ].join("\n"));

    await writeFile(join(root, ".legacy-modernization", "semantic-evidence", "compiler.json"),
      JSON.stringify({
        schemaVersion: 1,
        producer: "clang-index-test",
        revision: "abc123",
        edges: [{
          source: { repositoryId: "flightgear-main", file: "src/main.cpp", symbol: "run", usr: "c:@F@run#" },
          target: { repositoryUrl: "https://github.com/example/dep", file: "src/api.cpp", symbol: "Api::start", usr: "c:@N@Api@F@start#" },
          type: "calls",
          location: { file: "src/main.cpp", line: 2 },
          confidence: "high",
        }],
      }));

    await writeFile(join(root, ".legacy-modernization", "semantic-evidence", "lsp.json"),
      JSON.stringify({
        schemaVersion: 1,
        producer: "clangd-test",
        revision: "abc123",
        edges: [{
          source: { repositoryId: "flightgear-main", file: "src/main.cpp", symbol: "run" },
          target: { repositoryId: "flightgear-main", file: "src/service.cpp", symbol: "Service::update" },
          type: "references",
          line: 3,
          confidence: "high",
        }],
      }));

    await writeFile(join(root, ".legacy-modernization", "semantic-evidence", "repositories.json"),
      JSON.stringify({
        schemaVersion: 1,
        producer: "repo-registry-test",
        edges: [{
          source: { repositoryId: "flightgear-main", name: "FlightGear" },
          target: { repositoryUrl: "https://github.com/example/aircraft-data", name: "aircraft-data" },
          type: "depends_on",
          detail: "External data repository",
          confidence: "high",
        }],
      }));

    await writeFile(join(root, ".legacy-modernization", "semantic-evidence", "runtime.json"),
      JSON.stringify({
        spans: [
          {
            spanId: "parent-span", name: "simulate", attributes: {
              "service.name": "flightgear-core",
              "code.filepath": "src/main.cpp",
              "code.function.name": "run",
            },
          },
          {
            spanId: "db-span", parentSpanId: "parent-span", name: "SELECT customers",
            attributes: {
              "code.filepath": "src/db.cpp",
              "code.function.name": "CustomerStore::load",
              "db.sql.table": "customers",
              "db.operation.name": "SELECT",
            },
          },
          {
            spanId: "mq-span", parentSpanId: "parent-span", name: "send",
            attributes: {
              "code.filepath": "src/mq.cpp",
              "code.function.name": "EventBus::send",
              "messaging.destination.name": "flight-events",
              "messaging.operation.type": "publish",
            },
          },
        ],
      }));

    const snapshot = await scanRepository(root, 10_000, 24);
    assert.ok(snapshot.files.some((file) => file.path === "src/PAYROLL.cbl"));
    assert.ok(snapshot.files.some((file) => file.path === "jobs/PAYROLL.jcl"));
    assert.ok(snapshot.files.some((file) => file.path === ".gitmodules"));

    const graph = await buildSemanticGraph(root, snapshot, emptyAst);
    const evidenceKinds = new Set(graph.edges.map((edge) => edge.evidence.kind));
    const edgeTypes = new Set(graph.edges.map((edge) => edge.type));

    assert.ok(evidenceKinds.has("static-pattern"));
    assert.ok(evidenceKinds.has("cobol"));
    assert.ok(evidenceKinds.has("jcl"));
    assert.ok(evidenceKinds.has("compiler"));
    assert.ok(evidenceKinds.has("lsp"));
    assert.ok(evidenceKinds.has("runtime"));
    assert.ok(evidenceKinds.has("cross-repository"));
    assert.ok(edgeTypes.has("reads_data"));
    assert.ok(edgeTypes.has("writes_data"));
    assert.ok(edgeTypes.has("reads_file"));
    assert.ok(edgeTypes.has("writes_file"));
    assert.ok(edgeTypes.has("publishes"));
    assert.ok(edgeTypes.has("invokes"));
    assert.ok(edgeTypes.has("performs"));
    assert.ok(edgeTypes.has("copies"));
    assert.ok(graph.nodes.some((node) => node.kind === "job"));

    assert.ok(graph.cobolFindings.some((finding) => finding.kind === "condition-name" && finding.name === "HIGH-SALARY"));
    assert.ok(graph.cobolFindings.some((finding) => finding.kind === "branch-condition"));
    assert.ok(graph.cobolFindings.some((finding) => finding.kind === "business-action"));
    assert.ok(graph.coverage.compilerLspEdges >= 2);
    assert.equal(graph.coverage.runtimeSpans, 3);
    assert.equal(graph.coverage.externalEvidence["repositories.json"]?.loaded, true);
    assert.equal(graph.coverage.inventoryTruncated, false);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
