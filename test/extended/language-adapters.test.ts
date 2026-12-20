import assert from "node:assert/strict";
import test from "node:test";
import { getLanguageAdapter, LanguageAdapterRegistry } from "../../src/languages/registry.js";
import { detectPlatformCandidates } from "../../src/platforms/registry.js";

test("语言注册表支持 COBOL、C++ 和 Java，且只有 COBOL 执行固定格式预处理", () => {
  assert.equal(getLanguageAdapter(".cob")?.id, "cobol");
  assert.equal(getLanguageAdapter(".cpp")?.treeSitterGrammar, "cpp");
  assert.equal(getLanguageAdapter(".java")?.treeSitterGrammar, "java");
  assert.equal(typeof getLanguageAdapter(".cbl")?.prepareSource, "function");
  assert.equal(getLanguageAdapter(".java")?.prepareSource, undefined);
});

test("语言注册表拒绝扩展名冲突", () => {
  const registry = new LanguageAdapterRegistry([{ id: "first", extensions: [".x"], treeSitterGrammar: "x" }]);
  assert.throws(() => registry.register({ id: "second", extensions: [".X"], treeSitterGrammar: "y" }), /已注册/);
});

test("平台识别独立于语言注册表并返回候选证据", () => {
  const files = [
    { path: "src/MAIN.cbl", extension: ".cbl", language: "COBOL", sizeBytes: 20, modifiedAtMs: 0 },
    { path: "src/WORKER.java", extension: ".java", language: "Java", sizeBytes: 20, modifiedAtMs: 0 },
    { path: "pom.xml", extension: ".xml", language: "XML", sizeBytes: 20, modifiedAtMs: 0 },
    { path: "native/core.cpp", extension: ".cpp", language: "C++", sizeBytes: 20, modifiedAtMs: 0 },
    { path: "CMakeLists.txt", extension: ".txt", language: "Other", sizeBytes: 20, modifiedAtMs: 0 },
  ];
  const detected = detectPlatformCandidates(files);
  assert.deepEqual(detected.map((item) => item.id), ["ibm-mainframe", "java-enterprise", "native-cpp"]);
  assert.ok(detected.every((item) => item.confidence === "candidate" && item.sourceFiles.length > 0));
});
