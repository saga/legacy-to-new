import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { scanRepository } from "../../src/discovery/scanner.js";
import { buildSemanticGraph } from "../../src/semantic/graph.js";
import type { AstSnapshot } from "../../src/discovery/ast.js";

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
      "       01 WS-RECORD.",
      "          05 WS-SALARY PIC 9(7)V99.",
      "          05 WS-TAX PIC 9(7)V99.",
      "       88 HIGH-SALARY VALUE 100000 THRU 9999999.",
      "       PROCEDURE DIVISION.",
      "           DISPLAY 'UPDATE RESP INTO WS-RETURN-MSG'.",
      "           MOVE 0 TO WS-TAX.",
      "       IF HIGH-SALARY",
      "           COMPUTE WS-TAX = WS-SALARY * 0.2",
      "       END-IF.",
      "       CALL 'TAXCALC'.",
      "       PERFORM CALCULATE-TAX.",
      "       COPY TAX-COPY.",
      "       EXEC SQL",
      "           SELECT EMP_ID",
      "           INTO :WS-EMP",
      "           FROM EMPLOYEE",
      "           WHERE EMP_ID = :WS-EMP",
      "       END-EXEC.",
      "       EXEC CICS LINK PROGRAM('TAXSRV') END-EXEC.",
      "       EXEC CICS WRITEQ TS QUEUE('PAYROLL.Q') END-EXEC.",
    ].join("\n"));

    await writeFile(join(root, "src", "CALLER.cbl"), [
      "       IDENTIFICATION DIVISION.",
      "       PROGRAM-ID. CALLER.",
      "       PROCEDURE DIVISION.",
      "           CALL 'PAYROLL'.",
      "           COPY TAX-COPY.",
    ].join("\n"));

    await writeFile(join(root, "src", "TAX-COPY.cpy"), [
      "       01 TAX-CODE PIC X(3).",
    ].join("\n"));

    await writeFile(join(root, "src", "schema.ddl"), [
      "CREATE TABLE CARDDEMO.TRANSACTION_TYPE (",
      "  TYPE_CODE CHAR(2) NOT NULL,",
      "  TYPE_DESC VARCHAR(60),",
      "  PRIMARY KEY (TYPE_CODE)",
      ");",
      "CREATE TABLE CARDDEMO.TRANSACTION (",
      "  TRAN_ID CHAR(16),",
      "  TYPE_CODE CHAR(2) REFERENCES CARDDEMO.TRANSACTION_TYPE(TYPE_CODE)",
      ");",
    ].join("\n"));

    await mkdir(join(root, "jobs"), { recursive: true });
    await writeFile(join(root, "jobs", "PAYROLL.jcl"), [
      "//PAYJOB JOB (ACCT),'PAYROLL'",
      "//STEP1 EXEC PGM=PAYROLL",
      "//INPUT DD DSN=PAY.INPUT,DISP=SHR",
      "//OUTPUT DD DSN=PAY.OUTPUT,DISP=NEW",
    ].join("\n"));
    await writeFile(join(root, "jobs", "PAYPROC.prc"), [
      "//PAYPROC PROC",
      "//STEP1 EXEC PGM=PAYROLL",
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
    assert.ok(snapshot.files.some((file) => file.path === "jobs/PAYPROC.prc"));
    assert.ok(snapshot.files.some((file) => file.path === "src/schema.ddl"));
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

    // 同一逻辑实体在不同文件/引用位置只应生成一个节点，且来源指向定义文件。
    const payrollNodes = graph.nodes.filter((node) => node.kind === "program" && node.name === "PAYROLL");
    assert.equal(payrollNodes.length, 1);
    assert.equal(payrollNodes[0]?.source?.path, "src/PAYROLL.cbl");
    const copybookNodes = graph.nodes.filter((node) => node.kind === "copybook" && node.name === "TAX-COPY");
    assert.equal(copybookNodes.length, 1);
    assert.equal(copybookNodes[0]?.source?.path, "src/TAX-COPY.cpy");
    const procJob = graph.nodes.find((node) => node.kind === "job" && node.name === "PAYPROC");
    assert.equal(procJob?.source?.path, "jobs/PAYPROC.prc");
    const payrollEdges = graph.edges.filter((edge) => edge.target === payrollNodes[0]?.id);
    assert.ok(payrollEdges.some((edge) => edge.type === "invokes" && edge.evidence.kind === "jcl"));
    assert.ok(payrollEdges.some((edge) => edge.type === "invokes" && edge.evidence.kind === "cobol"));

    // SQL 提取只应来自 DDL 与 EXEC SQL 块，不应把 COBOL DISPLAY/MOVE 文本当作表。
    const tableNames = new Set(graph.nodes.filter((node) => node.kind === "table").map((node) => node.name));
    assert.ok(tableNames.has("EMPLOYEE"));
    assert.ok(tableNames.has("CARDDEMO.TRANSACTION_TYPE"));
    assert.ok(!tableNames.has("WS-RETURN-MSG"));
    assert.ok(!tableNames.has("RESP"));
    assert.ok(!tableNames.has("GO"));
    const ddlTable = graph.nodes.find((node) => node.kind === "table" && node.name === "CARDDEMO.TRANSACTION_TYPE");
    assert.equal(ddlTable?.source?.path, "src/schema.ddl");
    assert.ok(graph.edges.some((edge) => edge.type === "depends_on" &&
      edge.evidence.kind === "static-pattern" && edge.evidence.detail === "REFERENCES CARDDEMO.TRANSACTION_TYPE"));
    const employeeEdge = graph.edges.find((edge) => edge.type === "reads_data" && edge.evidence.detail === "FROM EMPLOYEE");
    assert.equal(employeeEdge?.evidence.line, 21);

    // COBOL 规则候选只保留高信号类别：88 条件名、01/77 记录级数据项、分支条件和算术/写操作。
    assert.ok(graph.cobolFindings.some((finding) => finding.kind === "condition-name" && finding.name === "HIGH-SALARY"));
    assert.ok(graph.cobolFindings.some((finding) => finding.kind === "branch-condition" &&
      !finding.detail.includes("END-IF")));
    assert.ok(graph.cobolFindings.some((finding) => finding.kind === "business-action" && finding.name === "COMPUTE"));
    assert.ok(!graph.cobolFindings.some((finding) => finding.kind === "business-action" && finding.name === "MOVE"));
    assert.ok(graph.cobolFindings.some((finding) => finding.kind === "data-item" && finding.name === "WS-RECORD"));
    assert.ok(!graph.cobolFindings.some((finding) => finding.kind === "data-item" && finding.name === "WS-SALARY"));
    assert.ok(!graph.cobolFindings.some((finding) => finding.detail.includes("END-IF")));
    assert.ok(graph.coverage.compilerLspEdges >= 2);
    assert.equal(graph.coverage.runtimeSpans, 3);
    assert.ok(graph.edges.every((edge) =>
      Boolean(edge.evidence.resolver?.id) && Boolean(edge.evidence.resolver?.version) &&
      Boolean(edge.evidence.resolver?.strategy) && Boolean(edge.evidence.resolution)));
    assert.ok(graph.edges.filter((edge) => edge.evidence.kind === "runtime").every((edge) =>
      edge.evidence.resolution === "observed" &&
      edge.evidence.resolver?.id === "opentelemetry-runtime-evidence"));
    assert.ok(graph.edges.filter((edge) => edge.evidence.kind === "tree-sitter-syntax").every((edge) =>
      edge.evidence.resolution === "syntactic" && edge.evidence.resolver?.id === "tree-sitter-ast"));
    assert.ok(graph.unresolved.length > 0);
    assert.ok(graph.unresolved.every((item) => item.confidence === "low" &&
      Boolean(item.resolver?.id) && Boolean(item.resolver?.version) &&
      Boolean(item.resolver?.strategy) && Boolean(item.resolution)));
    assert.equal(graph.coverage.externalEvidence["repositories.json"]?.loaded, true);
    assert.equal(graph.coverage.inventoryTruncated, false);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
