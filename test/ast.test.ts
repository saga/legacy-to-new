import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { analyzeRepositoryAst } from "../src/discovery/ast.js";
import { buildEntityGraph } from "../src/discovery/entity-graph.js";
import { scanRepository } from "../src/discovery/scanner.js";

test("Tree-sitter parses multiple languages and builds a provenance-backed entity graph", async () => {
  const root = await mkdtemp(join(tmpdir(), "legacy-ast-"));
  try {
    await mkdir(join(root, "src"), { recursive: true });
    await writeFile(join(root, "src", "util.ts"), "export function normalize(input: string) { return input.trim(); }\n");
    await writeFile(join(root, "src", "main.ts"), [
      'import { normalize } from "./util";',
      'import { neverFound } from "./missing-module";',
      "export function localHelper(value: string) { return value; }",
      "export class Application {",
      "  save() { return 1; }",
      "  start(value: string) { localHelper(value); missingLegacyApi(value); save(); return normalize(value); }",
      "}",
      "export class Other { save() { return 2; } }",
      "",
    ].join("\n"));
    await writeFile(join(root, "worker.py"), [
      "def run_job(value):",
      "    return str(value)",
      "",
    ].join("\n"));
    await writeFile(join(root, "CustomerLocal.hpp"), "struct CustomerLocal { int id; };\n");
    await writeFile(join(root, "Customer.hpp"), [
      '#include "CustomerLocal.hpp"',
      "#include <string>",
      "struct Customer {",
      "  std::string name;",
      "  int age;",
      "};",
      "",
    ].join("\n"));
    await writeFile(join(root, "Worker.java"), [
      "import java.util.List;",
      "public class Worker {",
      "  public void run() {}",
      "}",
      "",
    ].join("\n"));

    const snapshot = await scanRepository(root);
    const ast = await analyzeRepositoryAst(root, snapshot);
    assert.equal(ast.candidateFiles, 6);
    assert.equal(ast.analyzedFiles, 6);
    assert.equal(ast.parsedFiles, 6);
    assert.equal(ast.generator, "tree-sitter-wasm");

    const typescript = ast.files.find((file) => file.path === "src/main.ts");
    assert.equal(typescript?.parser, "tree-sitter");
    assert.equal(typescript?.status, "parsed");
    assert.ok(typescript?.symbols.some((symbol) => symbol.name === "Application" && symbol.kind === "class"));
    assert.ok(typescript?.imports.some((item) => item.specifier === "./util"));

    const python = ast.files.find((file) => file.path === "worker.py");
    assert.equal(python?.status, "parsed");
    assert.ok(python?.symbols.some((symbol) => symbol.name === "run_job"));

    const java = ast.files.find((file) => file.path === "Worker.java");
    assert.equal(java?.status, "parsed");
    assert.ok(java?.symbols.some((symbol) => symbol.name === "Worker" && symbol.kind === "class"));
    assert.ok(java?.imports.some((item) => item.specifier === "java.util.List"));

    const cpp = ast.files.find((file) => file.path === "Customer.hpp");
    assert.equal(cpp?.language, "cpp");
    assert.equal(cpp?.status, "parsed");
    assert.ok(cpp?.symbols.some((symbol) => symbol.name === "Customer" && symbol.kind === "class"));
    assert.ok(cpp?.imports.some((item) => item.specifier === "string"));

    const graph = buildEntityGraph(snapshot, ast);
    assert.ok(graph.entities.some((entity) => entity.type === "symbol" && entity.name === "Application"));
    assert.ok(graph.entities.some((entity) => entity.type === "symbol" && entity.name === "Worker"));
    assert.ok(graph.relations.some((relation) => relation.type === "contains"));
    assert.ok(graph.relations.some((relation) => relation.type === "imports"));
    const cppSource = graph.entities.find((entity) => entity.name === "Customer.hpp");
    const cppHeader = graph.entities.find((entity) => entity.name === "CustomerLocal.hpp");
    assert.ok(cppSource && cppHeader);
    assert.ok(graph.relations.some((relation) => relation.type === "imports" &&
      relation.source === cppSource.id && relation.target === cppHeader.id &&
      relation.evidence.resolution === "resolved"));
    const importedNormalize = graph.entities.find((entity) =>
      entity.type === "symbol" && entity.name === "normalize" && entity.source?.path === "src/util.ts");
    const localHelper = graph.entities.find((entity) =>
      entity.type === "symbol" && entity.name === "localHelper");
    assert.ok(importedNormalize && localHelper);
    assert.ok(graph.relations.some((relation) =>
      relation.type === "calls" && relation.target === localHelper.id &&
      relation.evidence.resolution === "resolved"));
    assert.ok(graph.relations.some((relation) =>
      relation.type === "calls" && relation.target === importedNormalize.id &&
      relation.evidence.resolution === "inferred"));
    const applicationSave = graph.entities.find((entity) =>
      entity.type === "symbol" && entity.name === "Application.save");
    const otherSave = graph.entities.find((entity) =>
      entity.type === "symbol" && entity.name === "Other.save");
    const applicationStart = graph.entities.find((entity) =>
      entity.type === "symbol" && entity.name === "Application.start");
    assert.ok(applicationSave && otherSave && applicationStart);
    assert.ok(graph.relations.some((relation) =>
      relation.type === "calls" && relation.source === applicationStart.id &&
      relation.target === applicationSave.id && relation.evidence.resolution === "resolved"));
    assert.equal(graph.relations.some((relation) =>
      relation.type === "calls" && relation.source === applicationStart.id &&
      relation.target === otherSave.id), false);
    assert.ok(graph.relations.some((relation) =>
      relation.type === "calls" && relation.evidence.resolution === "unresolved"));
    assert.ok(graph.relations.some((relation) =>
      relation.type === "depends_on" && relation.evidence.resolution === "unresolved"));
    const appEntity = graph.entities.find((entity) => entity.name === "Application");
    assert.ok(appEntity?.source?.path === "src/main.ts");
    assert.ok(graph.aliasIndex.Application?.includes(appEntity.id));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("COBOL SECTION 成为业务符号，paragraph 范围不越过下一 SECTION", async () => {
  const root = await mkdtemp(join(tmpdir(), "legacy-ast-cobol-section-"));
  try {
    await writeFile(join(root, "UPDACC.cbl"), [
      "       IDENTIFICATION DIVISION.",
      "       PROGRAM-ID. UPDACC.",
      "       PROCEDURE DIVISION.",
      "       INIT-SECTION SECTION.",
      "       INIT-PARA.",
      "           PERFORM GET-ME-OUT-OF-HERE",
      "           GOBACK.",
      "       GET-ME-OUT-OF-HERE SECTION.",
      "       GMOOH010.",
      "           GOBACK.",
    ].join("\n"));
    const snapshot = await scanRepository(root);
    const ast = await analyzeRepositoryAst(root, snapshot);
    const file = ast.files.find((item) => item.path === "UPDACC.cbl");
    assert.equal(file?.status, "parsed");
    const section = file?.symbols.find((item) => item.kind === "section" && item.name === "GET-ME-OUT-OF-HERE");
    const firstSection = file?.symbols.find((item) => item.kind === "section" && item.name === "INIT-SECTION");
    const paragraph = file?.symbols.find((item) => item.kind === "function" && item.name === "INIT-PARA");
    const sectionParagraph = file?.symbols.find((item) => item.kind === "function" && item.name === "GMOOH010");
    assert.deepEqual([firstSection?.startLine, firstSection?.endLine, paragraph?.startLine, paragraph?.endLine],
      [4, 7, 5, 7]);
    assert.deepEqual([section?.startLine, section?.endLine, sectionParagraph?.startLine, sectionParagraph?.endLine],
      [8, 10, 9, 10]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("Tree-sitter records syntax errors instead of silently treating them as valid", async () => {
  const root = await mkdtemp(join(tmpdir(), "legacy-ast-invalid-"));
  try {
    await writeFile(join(root, "broken.ts"), "export function {\n");
    const snapshot = await scanRepository(root);
    const ast = await analyzeRepositoryAst(root, snapshot);
    const result = ast.files.find((file) => file.path === "broken.ts");
    assert.equal(result?.status, "syntax_error");
    assert.ok((result?.diagnostics.length ?? 0) > 0);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("overloaded declarations keep distinct graph identities and calls remain ambiguous", async () => {
  const root = await mkdtemp(join(tmpdir(), "legacy-ast-overloads-"));
  try {
    await mkdir(join(root, "src"), { recursive: true });
    await writeFile(join(root, "src", "main.ts"), [
      "export function convert(value: string): string;",
      "export function convert(value: number): number;",
      "export function convert(value: string | number) { return value; }",
      "export function run() { return convert(1); }",
      "",
    ].join("\n"));
    const snapshot = await scanRepository(root);
    const ast = await analyzeRepositoryAst(root, snapshot);
    const graph = buildEntityGraph(snapshot, ast);
    const overloads = graph.entities.filter((entity) =>
      entity.type === "symbol" && entity.name === "convert");
    assert.ok(overloads.length >= 2, "each source declaration must retain an independent entity identity");
    assert.equal(new Set(overloads.map((entity) => entity.id)).size, overloads.length);
    const run = graph.entities.find((entity) => entity.type === "symbol" && entity.name === "run");
    assert.ok(run);
    const call = graph.relations.find((relation) =>
      relation.type === "calls" && relation.source === run.id);
    assert.ok(call);
    assert.equal(call.evidence.resolution, "ambiguous");
    assert.ok((call.evidence.candidateTargetIds?.length ?? 0) >= 2);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
