import assert from "node:assert/strict";
import test from "node:test";
import { generateCobolJavaRecord } from "../src/transformation/cobol-java.js";

const source = [
  "       01 UPDACCZ.",
  "       05 ACCOUNT-NUMBER PIC X(10).",
  "       05 ACCOUNT-BALANCE PIC S9(7)V99 COMP-3.",
].join("\n");

test("同名 COBOL 记录在 Request 和 Response Copybook 中生成独立 Java 文件", () => {
  const request = generateCobolJavaRecord(source, "src/api/UPDACC_request_0.cpy");
  const response = generateCobolJavaRecord(source, "src/api/UPDACC_response_0.cpy");
  const requestFile = request.changes.files[0]!;
  const responseFile = response.changes.files[0]!;
  assert.notEqual(requestFile.path, responseFile.path);
  assert.notEqual(requestFile.content, responseFile.content);
  assert.match(requestFile.path, /FromSourceUpdaccRequest0[A-F0-9]{6}\.java$/);
  assert.match(responseFile.path, /FromSourceUpdaccResponse0[A-F0-9]{6}\.java$/);
});
