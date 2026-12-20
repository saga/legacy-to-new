import assert from "node:assert/strict";
import test from "node:test";
import { generateCobolJavaRecord } from "../../src/transformation/cobol-java.js";

const source = [
  "       01 CUSTOMER-RECORD.",
  "       05 CUSTOMER-ID PIC X(10).",
  "       05 CUSTOMER-BALANCE PIC S9(7)V99 COMP-3.",
  "",
].join("\n");

test("COBOL 平面 01 级记录可生成有来源追踪的 Java record", () => {
  const result = generateCobolJavaRecord(source, "src/CUSTOMER.cbl");
  assert.equal(result.ir.programName, "CUSTOMER-RECORD");
  assert.equal(result.ir.dataElements.length, 2);
  assert.equal(result.ir.dataElements[0]?.targetType, "String customerId");
  assert.equal(result.ir.dataElements[1]?.targetType, "BigDecimal customerBalance");
  assert.equal(result.programIR.sourceLanguage, "cobol");
  assert.equal(result.programIR.declarations[0]?.kind, "record");
  assert.equal(result.programIR.declarations[0]?.fields[1]?.sourceType, "PIC S9(7)V99 COMP-3");
  assert.equal(result.spec.targetLanguage, "java");
  assert.equal(result.changes.files.length, 1);
  assert.match(result.changes.files[0]!.content, /public record CustomerRecord/);
  assert.match(result.changes.files[0]!.content, /import java\.math\.BigDecimal/);
  assert.equal(result.validation.status, "partial");
  assert.equal(result.validation.requiredHumanReview, true);
});

test("遇到未建模的数据布局语义时拒绝生成，避免静默丢失字段含义", () => {
  const occurs = [
    "       01 CUSTOMER-RECORD.",
    "       05 CUSTOMER-NAME PIC X(10) OCCURS 3 TIMES.",
  ].join("\n");
  assert.throws(() => generateCobolJavaRecord(occurs, "CUSTOMER.cbl"), /OCCURS/);

  const nested = [
    "       01 CUSTOMER-RECORD.",
    "       05 CUSTOMER-ADDRESS.",
    "       10 STREET-NAME PIC X(20).",
  ].join("\n");
  assert.throws(() => generateCobolJavaRecord(nested, "CUSTOMER.cbl"), /平面字段/);
});

test("FILLER 不会被静默丢弃", () => {
  const filler = [
    "       01 CUSTOMER-RECORD.",
    "       05 FILLER PIC X(2).",
    "       05 CUSTOMER-ID PIC X(10).",
  ].join("\n");
  assert.throws(() => generateCobolJavaRecord(filler, "CUSTOMER.cbl"), /FILLER/);
});
