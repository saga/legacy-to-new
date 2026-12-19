import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import { analyzeRepositoryAst } from "../src/discovery/ast.js";
import { buildEntityGraph } from "../src/discovery/entity-graph.js";
import { scanRepository } from "../src/discovery/scanner.js";

test("正式 AST 分析入口会预处理固定格式 COBOL 并解析 PROGRAM-ID 与 COPY", async () => {
  const root = await mkdtemp(join(tmpdir(), "legacy-cobol-pipeline-"));
  try {
    await mkdir(join(root, "src"), { recursive: true });
    await writeFile(join(root, "src", "MAIN.cbl"), [
      "000100 IDENTIFICATION DIVISION.",
      "000200 PROGRAM-ID. MAIN-PROGRAM.",
      "000300 DATA DIVISION.",
      "000400 WORKING-STORAGE SECTION.",
      "000500 COPY MAIN-RECORD.",
      "000600 PROCEDURE DIVISION.",
      "000700     CALL 'SUB-PROGRAM'.",
      "000800     STOP RUN.",
    ].join("\n") + "\n");
    await writeFile(join(root, "src", "MAIN-RECORD.cpy"), [
      "000100 01 MAIN-RECORD.",
      "000200    05 MAIN-ID PIC X(10).",
    ].join("\n") + "\n");

    const snapshot = await scanRepository(root);
    const ast = await analyzeRepositoryAst(root, snapshot);
    const main = ast.files.find((file) => file.path === "src/MAIN.cbl");
    assert.equal(main?.status, "parsed", main?.diagnostics.join("\n"));
    assert.ok(main?.symbols.some((symbol) =>
      symbol.name === "MAIN-PROGRAM" && symbol.kind === "module"));
    assert.ok(main?.imports.some((item) => item.specifier === "MAIN-RECORD"));

    const graph = buildEntityGraph(snapshot, ast);
    const mainId = graph.entities.find((entity) => entity.type === "file" && entity.name === "src/MAIN.cbl")?.id;
    const copyId = graph.entities.find((entity) => entity.type === "file" && entity.name === "src/MAIN-RECORD.cpy")?.id;
    assert.ok(mainId && copyId);
    assert.ok(graph.relations.some((relation) =>
      relation.type === "imports" && relation.source === mainId && relation.target === copyId));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("CardDemo 固定版本的 COBOL 与 Copybook 语料可进入正式 AST 流程", {
  skip: !process.env.CARDDEMO_REPOSITORY,
}, async () => {
  const root = resolve(process.env.CARDDEMO_REPOSITORY!);
  const snapshot = await scanRepository(root, 100_000, 40);
  const cobolFiles = snapshot.files.filter((file) =>
    [".cbl", ".cob", ".cobol", ".cpy"].includes(file.extension));
  assert.ok(cobolFiles.length >= 80, "固定语料应包含足够的 COBOL / Copybook 文件");

  const ast = await analyzeRepositoryAst(root, snapshot);
  const parsed = ast.files.filter((file) => file.language === "cobol");
  const successfullyParsed = parsed.filter((file) => file.status === "parsed");
  const syntaxErrors = parsed.filter((file) => file.status === "syntax_error");
  process.stdout.write(
    "CardDemo 解析诊断：文件 " + cobolFiles.length +
    "，已处理 " + parsed.length + "，成功 " + successfullyParsed.length +
    "，语法错误 " + syntaxErrors.length + "\n" +
    syntaxErrors.slice(0, 16).map((file) =>
      file.path + ": " + file.diagnostics.slice(0, 5).join(" | ")).join("\n") + "\n",
  );
  assert.ok(parsed.length >= 80, "AST 应实际处理大部分 COBOL / Copybook 文件");
  assert.ok(successfullyParsed.length >= Math.floor(cobolFiles.length * 0.5),
    "至少一半的 COBOL / Copybook 文件应通过语法解析");

  const moduleSymbols = parsed.flatMap((file) => file.symbols)
    .filter((symbol) => symbol.kind === "module");
  assert.ok(moduleSymbols.length >= 10, "应识别真实程序的 PROGRAM-ID");

  const copyImports = parsed.flatMap((file) => file.imports);
  assert.ok(copyImports.length >= 20, "应提取真实 COBOL COPY 引用");

  const entities = buildEntityGraph(snapshot, ast);
  assert.ok(entities.relations.filter((relation) => relation.type === "imports").length >= 20,
    "Copybook 文件应进入项目内依赖关系图");

  process.stdout.write(
    "CardDemo COBOL 回归：文件 " + cobolFiles.length +
    "，已解析 " + successfullyParsed.length +
    "，语法错误 " + parsed.filter((file) => file.status === "syntax_error").length +
    "，PROGRAM-ID " + moduleSymbols.length +
    "，COPY 引用 " + copyImports.length + "\n",
  );
});
