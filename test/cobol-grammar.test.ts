import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import test from "node:test";
import { Language, Parser, Query } from "web-tree-sitter";
import { prepareCobolSource } from "../src/parsers/cobol/source.js";

const grammarPath = resolve("src/parsers/cobol/tree-sitter-cobol.wasm");
const tagsPath = resolve("src/parsers/cobol/queries/tags.scm");
const fixtureRoot = resolve("src/parsers/cobol/test/fixtures");

test("自有 COBOL WASM 可由当前 web-tree-sitter 加载并解析样例", {
  skip: !existsSync(grammarPath),
}, async () => {
  await Parser.init();
  const language = await Language.load(grammarPath);
  const parser = new Parser();
  parser.setLanguage(language);
  const query = new Query(language, await readFile(tagsPath, "utf8"));

  try {
    for (const name of ["hello.cbl", "copy-replacing.cbl", "embedded-sql.cbl"]) {
      const source = await readFile(resolve(fixtureRoot, name), "utf8");
      const prepared = prepareCobolSource(source);
      if (name === "embedded-sql.cbl") {
        assert.ok(prepared.includes("END!EXEC"), "嵌入式语言结束标记应转换为等长独立 token");
      }
      const tree = parser.parse(prepared);
      assert.ok(tree, name + " 应生成语法树");
      try {
        assert.equal(tree.rootNode.hasError, false, name + " 不应包含语法错误：" + tree.rootNode.toString());
      } finally {
        tree.delete();
      }
    }

    const hello = await readFile(resolve(fixtureRoot, "hello.cbl"), "utf8");
    const preparedHello = prepareCobolSource(hello);
    assert.equal(preparedHello.slice(0, 7), "       ", "固定格式前七列应转换为空格");
    assert.equal(preparedHello.split("\n").length, hello.split("\n").length, "预处理不应改变行数");
    const tree = parser.parse(preparedHello);
    assert.ok(tree);
    try {
      const captures = query.matches(tree.rootNode).flatMap((match) => match.captures.map((capture) => capture.name));
      assert.ok(captures.includes("definition.function"), "应识别段落定义");
      assert.ok(captures.includes("definition.variable"), "应识别数据项定义");
      assert.ok(captures.includes("reference.call"), "应识别 CALL 引用");
    } finally {
      tree.delete();
    }

    const copy = await readFile(resolve(fixtureRoot, "copy-replacing.cbl"), "utf8");
    const copyTree = parser.parse(prepareCobolSource(copy));
    assert.ok(copyTree);
    try {
      const captures = query.matches(copyTree.rootNode).flatMap((match) => match.captures.map((capture) => capture.name));
      assert.ok(captures.includes("reference.import"), "应识别 COPY 引用");
    } finally {
      copyTree.delete();
    }
  } finally {
    query.delete();
    parser.delete();
  }
});

test("固定格式预处理保留位置并清空第 73 至 80 列识别区", () => {
  const sourceLine = "000100 " + "DISPLAY 'X'.".padEnd(65, " ") + "SEQ00001";
  const prepared = prepareCobolSource(sourceLine + "\n");
  assert.equal(prepared.length, sourceLine.length + 1);
  assert.equal(prepared.slice(0, 7), "       ");
  assert.equal(prepared.slice(72, 80), "        ");
  assert.equal(prepared.split("\n").length, 2);
});

test("固定格式续行合并到上一行并保持行数", () => {
  const source = "000100     01  WS-TEXT PIC X(20) VALUE 'HELLO\n000200-        'WORLD'.\n";
  const prepared = prepareCobolSource(source);
  const lines = prepared.split("\n");
  assert.equal(lines.length, 3, "续行预处理不应改变行数");
  assert.ok(lines[0]?.includes("'HELLOWORLD'."), "续行文本应合并进上一行的字面量：" + lines[0]);
  assert.equal(lines[1], " ".repeat(lines[1]?.length ?? 0), "续行占位行应清空");
});

test("Area A 段落标题带标记，语句与保留字不被误判为段落", () => {
  const source = [
    "       PROCEDURE DIVISION.",
    "       MAIN-PARA.",
    "           EXIT.",
    "       END-PARA.",
    "",
  ].join("\n");
  const lines = prepareCobolSource(source).split("\n");
  assert.ok(lines[1]?.startsWith("~"), "段落标题应带段落标记：" + lines[1]);
  assert.ok(lines[2]?.startsWith(" "), "EXIT 语句不应被标记为段落：" + lines[2]);
  assert.ok(lines[3]?.startsWith("~"), "END-PARA 是合法段落名：" + lines[3]);
});

test("重写后的 COBOL 语法可解析 PERFORM THRU、EVALUATE、引用修饰与 EXIT 段落", {
  skip: !existsSync(grammarPath),
}, async () => {
  await Parser.init();
  const language = await Language.load(grammarPath);
  const parser = new Parser();
  parser.setLanguage(language);
  const query = new Query(language, await readFile(tagsPath, "utf8"));
  const source = [
    "       IDENTIFICATION DIVISION.",
    "       PROGRAM-ID. SAMPLE.",
    "       DATA DIVISION.",
    "       WORKING-STORAGE SECTION.",
    "       01  WS-REC.",
    "           05  WS-NAME     PIC X(10) VALUE ALL '*'.",
    "           05  WS-AMT      PIC S9(7)V99 COMP-3.",
    "       PROCEDURE DIVISION.",
    "       MAIN-SECTION SECTION.",
    "       MAIN-PARA.",
    "           PERFORM GET-ME-OUT-OF-HERE",
    "           PERFORM SUB-PARA THRU SUB-PARA-END",
    "           EVALUATE WS-NAME",
    "               WHEN 'A'",
    "                   MOVE 'B' TO WS-NAME",
    "               WHEN OTHER",
    "                   CONTINUE",
    "           END-EVALUATE",
    "           IF WS-AMT > 0",
    "               DISPLAY WS-NAME(1:3)",
    "           END-IF",
    "           CALL 'SUBPROG' USING WS-REC",
    "           GOBACK.",
    "       SUB-PARA.",
    "           EXIT.",
    "       SUB-PARA-END.",
    "           EXIT.",
    "       GET-ME-OUT-OF-HERE SECTION.",
    "       GMOOH010.",
    "           GOBACK.",
    "",
  ].join("\n");
  try {
    const tree = parser.parse(prepareCobolSource(source));
    assert.ok(tree);
    try {
      assert.equal(tree.rootNode.hasError, false, "样例不应包含语法错误：" + tree.rootNode.toString());
      const functions = query.matches(tree.rootNode)
        .flatMap((match) => match.captures)
        .filter((capture) => capture.name === "definition.function")
        .map((capture) => capture.node.text.replace(/^[~^]\s*/, "").replace(/\s+SECTION\.?\s*$/i, "").trim());
      assert.deepEqual(functions, ["MAIN-PARA", "SUB-PARA", "SUB-PARA-END", "GMOOH010"]);
      const sectionNames = query.matches(tree.rootNode)
        .flatMap((match) => match.captures)
        .filter((capture) => capture.name === "definition.section")
        .map((capture) => capture.node.text
          .replace(/^[~^]\s*/, "")
          .replace(/\s+SECTION\.?\s*$/i, "")
          .trim());
      assert.deepEqual(sectionNames, ["MAIN-SECTION", "GET-ME-OUT-OF-HERE"]);
      const matches = query.matches(tree.rootNode);
      const captures = matches.flatMap((match) => match.captures.map((capture) => capture.name));
      assert.ok(captures.includes("reference.call"), "应识别 CALL / PERFORM 引用");
      const performedTargets = matches
        .filter((match) => match.captures.some((capture) => capture.name === "reference.call"))
        .flatMap((match) => match.captures)
        .filter((capture) => capture.name === "name")
        .map((capture) => capture.node.text.replace(/^['"]|['"]$/g, ""));
      assert.ok(performedTargets.includes("GET-ME-OUT-OF-HERE"),
        "PERFORM SECTION 必须进入调用引用：" + performedTargets.join(", "));
    } finally {
      tree.delete();
    }
  } finally {
    query.delete();
    parser.delete();
  }
});
