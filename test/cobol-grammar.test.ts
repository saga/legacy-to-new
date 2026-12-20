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
