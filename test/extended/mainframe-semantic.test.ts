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
  generatedAt: "2026-12-20T00:00:00.000Z",
  generator: "tree-sitter-wasm",
  candidateFiles: 0,
  analyzedFiles: 0,
  parsedFiles: 0,
  truncated: false,
  parserCounts: {},
  unsupportedExtensions: [],
  files: [],
};

test("主机语义层识别 BMS、CSD、IMS、DCLGEN、MQ、JCL 续行与符号参数", async () => {
  const root = await mkdtemp(join(tmpdir(), "legacy-mainframe-evidence-"));
  try {
    await mkdir(join(root, "src"), { recursive: true });
    await mkdir(join(root, "bms"), { recursive: true });
    await mkdir(join(root, "csd"), { recursive: true });
    await mkdir(join(root, "ims"), { recursive: true });
    await mkdir(join(root, "jobs"), { recursive: true });

    await writeFile(join(root, "src", "MAIN.cbl"), [
      "000100 IDENTIFICATION DIVISION.",
      "000200 PROGRAM-ID. MAIN.",
      "000300 ENVIRONMENT DIVISION.",
      "000400 FILE-CONTROL.",
      "000500 SELECT INPUT-FILE ASSIGN TO INPUT01",
      "000600     ORGANIZATION IS SEQUENTIAL.",
      "000700 DATA DIVISION.",
      "000800 PROCEDURE DIVISION.",
      "000900     CALL 'MQOPEN'.",
      "001000     CALL 'CBLTDLI' USING 'GU' DB-PCB.",
      "001100     EXEC CICS START TRANSID('TXN1') END-EXEC.",
      "001200     EXEC CICS WRITEQ TD QUEUE('OUT.Q') END-EXEC.",
      "001300     STOP RUN.",
    ].join("\n") + "\n");

    await writeFile(join(root, "src", "SCHEMA.dcl"), [
      "           EXEC SQL DECLARE CARDDEMO.CUSTOMER TABLE",
      "           ( CUSTOMER_ID CHAR(12) NOT NULL ) END-EXEC.",
    ].join("\n") + "\n");

    await writeFile(join(root, "bms", "MAIN.bms"), [
      "MAPSET1 DFHMSD LANG=COBOL,MODE=INOUT",
      "MAP1 DFHMDI SIZE=(24,80)",
      "FIELD1 DFHMDF POS=(1,1),LENGTH=10",
    ].join("\n") + "\n");

    await writeFile(join(root, "csd", "MAIN.csd"), [
      "DEFINE MAPSET(MAPSET1) GROUP(CARDDEMO)",
      "DEFINE PROGRAM(MAIN) GROUP(CARDDEMO)",
      "       LANGUAGE(COBOL) MAPSET(MAPSET1)",
      "DEFINE TRANSACTION(TXN1) GROUP(CARDDEMO)",
      "       PROGRAM(MAIN)",
    ].join("\n") + "\n");

    await writeFile(join(root, "ims", "MAIN.psb"), [
      "PCB1 PCB TYPE=DB,DBDNAME=DB1",
      "SENSEG NAME=ROOT,PARENT=0",
      "SENSEG NAME=CHILD,PARENT=ROOT",
    ].join("\n") + "\n");
    await writeFile(join(root, "ims", "DB1.dbd"), [
      "DBD NAME=DB1,ACCESS=(HIDAM,VSAM)",
      "SEGM NAME=ROOT,PARENT=0,BYTES=100",
      "FIELD NAME=(KEY,SEQ,U),START=1,BYTES=6,TYPE=P",
    ].join("\n") + "\n");

    await writeFile(join(root, "jobs", "RUN.jcl"), [
      "//SET1 SET HLQ=ARCHIVE",
      "//JOB1 JOB (ACCT),'MAIN'",
      "//STEP EXEC PGM=MAIN,",
      "//         REGION=0M",
      "//INPUT DD DSN=&HLQ..INPUT,",
      "//       DISP=SHR",
      "//OUTPUT DD DSN=ARCHIVE.OUTPUT,",
      "//        DISP=(NEW,CATLG)",
      "//PROCSTEP EXEC PROC=BATCH",
    ].join("\n") + "\n");
    await writeFile(join(root, "jobs", "BATCH.prc"), [
      "//BATCH PROC HLQ=ARCHIVE",
      "//STEP EXEC PGM=WORKER",
      "//       REGION=0M",
    ].join("\n") + "\n");

    const snapshot = await scanRepository(root, 10_000, 24);
    const graph = await buildSemanticGraph(root, snapshot, emptyAst);
    const node = (kind: string, name: string) =>
      graph.nodes.find((item) => item.kind === kind && item.name.toUpperCase() === name.toUpperCase());
    const edge = (source: string, target: string, type: string) =>
      graph.edges.some((item) => item.source === source && item.target === target && item.type === type);

    const mainProgram = node("program", "MAIN");
    assert.ok(mainProgram);
    assert.ok(node("file_resource", "INPUT01"), "应识别跨行 SELECT/ASSIGN TO");
    assert.ok(node("table", "CARDDEMO.CUSTOMER"), "应识别 DCLGEN EXEC SQL DECLARE TABLE");
    assert.ok(node("screen", "MAPSET1"), "应识别 BMS MAPSET");
    assert.ok(node("screen", "MAP1"), "应识别 BMS MAP");
    assert.ok(node("symbol", "FIELD1"), "应识别 BMS 字段");
    const transaction = node("transaction", "TXN1");
    assert.ok(transaction, "应识别 CSD transaction");
    assert.ok(edge(transaction.id, mainProgram.id, "invokes"), "应建立 transaction 到 program 关系");
    const pcb = node("pcb", "PCB1");
    const rootSegment = node("ims_segment", "ROOT");
    const childSegment = node("ims_segment", "CHILD");
    const database = node("database", "DB1");
    assert.ok(pcb && rootSegment && childSegment && database, "应识别 IMS PCB、DBD 和 segment");
    assert.ok(edge(pcb.id, database.id, "depends_on"));
    assert.ok(edge(pcb.id, rootSegment.id, "contains"));
    assert.ok(edge(rootSegment.id, childSegment.id, "contains"));
    assert.ok(node("service", "IBM MQ"), "应识别 IBM MQ API");
    assert.ok(node("database", "IMS"), "应识别 IMS DL/I API");
    assert.ok(node("queue", "OUT.Q"), "应识别 CICS transient-data queue");
    assert.ok(node("file_resource", "ARCHIVE.INPUT"), "应展开 JCL SET 符号参数");
    assert.ok(node("file_resource", "ARCHIVE.OUTPUT"), "应识别 JCL 多行 DD 参数");
    assert.ok(node("program", "WORKER"), "应解析 PROC 中的 EXEC PGM");
    assert.ok(graph.unresolved.some((item) => item.category === "mq-queue-binding"),
      "无法从 MQ 句柄静态确定队列时应明确标记未决证据");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
