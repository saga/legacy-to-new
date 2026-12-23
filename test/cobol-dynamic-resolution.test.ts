import assert from "node:assert/strict";
import test from "node:test";
import { analyzeCobolDynamicCalls } from "../src/discovery/cobol-dynamic-resolution.js";

test("COBOL CALL identifier 可绑定到此前唯一 MOVE 字面量", () => {
  const result = analyzeCobolDynamicCalls([
    "       IDENTIFICATION DIVISION.",
    "       PROGRAM-ID. DRIVER.",
    "       DATA DIVISION.",
    "       WORKING-STORAGE SECTION.",
    "       01 WS-PROGRAM PIC X(8).",
    "       PROCEDURE DIVISION.",
    "           MOVE 'PAYMENT' TO WS-PROGRAM.",
    "           CALL WS-PROGRAM USING WS-REQUEST.",
  ].join("\n"), new Set(["WS-PROGRAM", "WS-REQUEST"]));

  assert.equal(result.length, 1);
  assert.equal(result[0]?.status, "resolved");
  assert.equal(result[0]?.confidence, "medium");
  assert.deepEqual(result[0]?.targets, ["PAYMENT"]);
  assert.equal(result[0]?.line, 8);
  assert.equal(result[0]?.resolverId, "cobol-dynamic-call");
  assert.equal(result[0]?.resolverVersion, "1.0.0");
});

test("COBOL CALL identifier 的多重赋值保留歧义", () => {
  const result = analyzeCobolDynamicCalls([
    "       PROCEDURE DIVISION.",
    "           IF WS-MODE = 'P'.",
    "             MOVE 'PAYMENT' TO WS-PROGRAM.",
    "           ELSE",
    "             MOVE 'REFUND' TO WS-PROGRAM.",
    "           END-IF.",
    "           CALL WS-PROGRAM.",
  ].join("\n"), new Set(["WS-PROGRAM"]));

  assert.equal(result[0]?.status, "ambiguous");
  assert.equal(result[0]?.confidence, "low");
  assert.deepEqual(result[0]?.targets, ["PAYMENT", "REFUND"]);
  assert.equal(result[0]?.resolverId, "cobol-dynamic-call");
  assert.equal(result[0]?.resolverVersion, "1.0.0");
});

test("COBOL CALL 不会使用调用点之后的赋值或未经声明的变量", () => {
  const result = analyzeCobolDynamicCalls([
    "       PROCEDURE DIVISION.",
    "           CALL WS-PROGRAM.",
    "           MOVE 'PAYMENT' TO WS-PROGRAM.",
    "           CALL WS-UNKNOWN.",
  ].join("\n"), new Set(["WS-PROGRAM"]));

  assert.equal(result[0]?.status, "unresolved");
  assert.equal(result[0]?.confidence, "low");
  assert.equal(result[1]?.status, "unresolved");
  assert.equal(result[0]?.resolverId, "cobol-dynamic-call");
  assert.equal(result[1]?.resolverVersion, "1.0.0");
});


test("COBOL MOVE 标识符链可传播唯一目标", () => {
  const result = analyzeCobolDynamicCalls([
    "       PROCEDURE DIVISION.",
    "           MOVE 'PAYMENT' TO WS-SOURCE.",
    "           MOVE WS-SOURCE TO WS-MIDDLE.",
    "           MOVE WS-MIDDLE TO WS-PROGRAM.",
    "           CALL WS-PROGRAM.",
  ].join("\n"), new Set(["WS-SOURCE", "WS-MIDDLE", "WS-PROGRAM"]));

  assert.equal(result.length, 1);
  assert.equal(result[0]?.status, "resolved");
  assert.equal(result[0]?.confidence, "medium");
  assert.deepEqual(result[0]?.targets, ["PAYMENT"]);
  assert.equal(result[0]?.line, 5);
});

test("COBOL 直线 MOVE 按顺序覆盖先前字面量", () => {
  const result = analyzeCobolDynamicCalls([
    "       PROCEDURE DIVISION.",
    "           MOVE 'PAYMENT' TO WS-PROGRAM.",
    "           MOVE 'REFUND' TO WS-PROGRAM.",
    "           CALL WS-PROGRAM.",
  ].join("\n"), new Set(["WS-PROGRAM"]));

  assert.equal(result[0]?.status, "resolved");
  assert.equal(result[0]?.confidence, "medium");
  assert.deepEqual(result[0]?.targets, ["REFUND"]);
});

test("COBOL 未知 MOVE 来源会覆盖旧值并保留 unresolved", () => {
  const result = analyzeCobolDynamicCalls([
    "       PROCEDURE DIVISION.",
    "           MOVE 'PAYMENT' TO WS-PROGRAM.",
    "           MOVE WS-UNKNOWN TO WS-PROGRAM.",
    "           CALL WS-PROGRAM.",
  ].join("\n"), new Set(["WS-PROGRAM", "WS-UNKNOWN"]));

  assert.equal(result[0]?.status, "unresolved");
  assert.equal(result[0]?.confidence, "low");
  assert.deepEqual(result[0]?.targets, []);
});
