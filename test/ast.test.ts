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
      relation.evidence.resolution === "resolved" &&
      relation.evidence.resolver?.id === "module-export-call-resolver"));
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

test("TypeScript import alias、default、namespace 与 re-export 按模块可见性解析", async () => {
  const root = await mkdtemp(join(tmpdir(), "legacy-ast-module-bindings-"));
  try {
    await mkdir(join(root, "src"), { recursive: true });
    await writeFile(join(root, "src", "util.ts"), [
      "export function normalize(value: string) { return value.trim(); }",
      "export default function defaultTransform(value: string) { return value.toUpperCase(); }",
      "export const transform = (value: string) => value.trim();",
      "function hiddenImplementation() { return 0; }",
      "",
    ].join("\n"));
    await writeFile(join(root, "src", "other.ts"), [
      "export function fromStar() { return 1; }",
      "",
    ].join("\n"));
    await writeFile(join(root, "src", "facade.ts"), [
      'export { normalize as clean } from "./util";',
      'export * from "./other";',
      'export * as helpers from "./util";',
      "",
    ].join("\n"));
    await writeFile(join(root, "src", "main.ts"), [
      'import { clean as renamedClean, helpers as nested } from "./facade";',
      'import defaultTransform from "./util";',
      'import { transform as normalizeArrow } from "./util";',
      'import * as api from "./util";',
      'import { hiddenImplementation as invisible } from "./util";',
      'import { fromStar } from "./facade";',
      "export function run() {",
      "  renamedClean();",
      "  defaultTransform('a');",
      "  normalizeArrow('z');",
      "  api.normalize('b');",
      "  nested.normalize('c');",
      "  fromStar();",
      "  invisible();",
      "}",
      "",
    ].join("\n"));

    const snapshot = await scanRepository(root);
    const ast = await analyzeRepositoryAst(root, snapshot);
    const mainAst = ast.files.find((file) => file.path === "src/main.ts");
    const utilAst = ast.files.find((file) => file.path === "src/util.ts");
    const facadeAst = ast.files.find((file) => file.path === "src/facade.ts");
    assert.deepEqual(utilAst?.exports?.map((item) => [item.localName, item.exportedName]).sort(),
      [["defaultTransform", "default"], ["normalize", "normalize"], ["transform", "transform"]]);
    assert.ok(mainAst?.imports.some((item) => item.bindings?.some((binding) =>
      binding.importedName === "clean" && binding.localName === "renamedClean")));
    assert.ok(mainAst?.imports.some((item) => item.bindings?.some((binding) =>
      binding.kind === "default" && binding.localName === "defaultTransform")));
    assert.ok(mainAst?.imports.some((item) => item.bindings?.some((binding) =>
      binding.kind === "namespace" && binding.localName === "api")));
    assert.ok(facadeAst?.imports.some((item) => item.bindings?.some((binding) =>
      binding.kind === "star")));
    assert.ok(facadeAst?.imports.some((item) => item.bindings?.some((binding) =>
      binding.kind === "namespace" && binding.exportedName === "helpers")));

    const graph = buildEntityGraph(snapshot, ast);
    const run = graph.entities.find((entity) =>
      entity.type === "symbol" && entity.name === "run" && entity.source?.path === "src/main.ts");
    assert.ok(run);
    const calls = graph.relations.filter((relation) => relation.type === "calls" && relation.source === run.id);
    const targetNames = calls.map((relation) => graph.entities.find((entity) => entity.id === relation.target)?.name);
    assert.ok(targetNames.includes("normalize"));
    assert.ok(targetNames.includes("defaultTransform"));
    assert.ok(targetNames.includes("transform"));
    assert.ok(targetNames.includes("fromStar"));
    assert.equal(calls.filter((relation) => relation.evidence.resolution === "resolved").length, 6);
    assert.ok(calls.filter((relation) => relation.evidence.resolution === "resolved").every((relation) =>
      relation.evidence.resolver?.id === "module-export-call-resolver" &&
      relation.evidence.resolver.version === "1.0.0" && Boolean(relation.evidence.resolver.strategy)));
    const invisibleCall = calls.find((relation) =>
      graph.entities.find((entity) => entity.id === relation.target)?.name === "invisible");
    assert.ok(invisibleCall);
    assert.equal(invisibleCall.evidence.resolution, "unresolved");
    assert.equal(graph.entities.some((entity) =>
      entity.type === "symbol" && entity.name === "hiddenImplementation"), true);
    assert.equal(calls.some((relation) =>
      relation.target === graph.entities.find((entity) =>
        entity.type === "symbol" && entity.name === "hiddenImplementation")?.id), false);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("import alias 的 overload 与重导出歧义不会被静默消除", async () => {
  const root = await mkdtemp(join(tmpdir(), "legacy-ast-module-overloads-"));
  try {
    await mkdir(join(root, "src"), { recursive: true });
    await writeFile(join(root, "src", "overloads.ts"), [
      "export function convert(value: string): string;",
      "export function convert(value: number): number;",
      "export function convert(value: string | number) { return value; }",
      "",
    ].join("\n"));
    await writeFile(join(root, "src", "facade.ts"),
      'export { convert as coerce } from "./overloads";\n');
    await writeFile(join(root, "src", "main.ts"), [
      'import { coerce as convertValue } from "./facade";',
      "export function run() { return convertValue(1); }",
      "",
    ].join("\n"));

    const snapshot = await scanRepository(root);
    const ast = await analyzeRepositoryAst(root, snapshot);
    const graph = buildEntityGraph(snapshot, ast);
    const run = graph.entities.find((entity) =>
      entity.type === "symbol" && entity.name === "run" && entity.source?.path === "src/main.ts");
    assert.ok(run);
    const call = graph.relations.find((relation) => relation.type === "calls" && relation.source === run.id);
    assert.ok(call);
    assert.equal(call.evidence.resolution, "ambiguous");
    assert.ok((call.evidence.candidateTargetIds?.length ?? 0) >= 2);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});


test("循环 re-export 不会无限递归或伪造调用目标", async () => {
  const root = await mkdtemp(join(tmpdir(), "legacy-ast-module-cycle-"));
  try {
    await mkdir(join(root, "src"), { recursive: true });
    await writeFile(join(root, "src", "cycle-a.ts"),
      'export { execute } from "./cycle-b";\n');
    await writeFile(join(root, "src", "cycle-b.ts"),
      'export { execute } from "./cycle-a";\n');
    await writeFile(join(root, "src", "main.ts"), [
      'import { execute as run } from "./cycle-a";',
      "export function start() { run(); }",
      "",
    ].join("\n"));

    const snapshot = await scanRepository(root);
    const ast = await analyzeRepositoryAst(root, snapshot);
    const graph = buildEntityGraph(snapshot, ast);
    const start = graph.entities.find((entity) =>
      entity.type === "symbol" && entity.name === "start" && entity.source?.path === "src/main.ts");
    assert.ok(start);
    const call = graph.relations.find((relation) =>
      relation.type === "calls" && relation.source === start.id);
    assert.ok(call);
    assert.equal(call.evidence.resolution, "unresolved");
    assert.equal(call.confidence, "low");
    assert.equal(call.evidence.resolver?.id, "module-export-call-resolver");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});


test("Python from-import alias 与模块 namespace alias 按仓库公开符号解析", async () => {
  const root = await mkdtemp(join(tmpdir(), "legacy-python-module-bindings-"));
  try {
    await mkdir(join(root, "app"), { recursive: true });
    await mkdir(join(root, "src"), { recursive: true });
    await writeFile(join(root, "app", "__init__.py"), "");
    await writeFile(join(root, "app", "utils.py"), [
      "def normalize(value):",
      "    return value.strip()",
      "",
      "def _private_helper(value):",
      "    return value",
      "",
      "__all__ = ['normalize']",
      "",
    ].join("\n"));
    await writeFile(join(root, "src", "main.py"), [
      "from app.utils import normalize as clean",
      "from app.utils import _private_helper as private",
      "import app.utils as util",
      "from app.utils import *",
      "",
      "def run(value):",
      "    clean(value)",
      "    private(value)",
      "    util.normalize(value)",
      "    normalize(value)",
      "",
    ].join("\n"));

    const snapshot = await scanRepository(root);
    const ast = await analyzeRepositoryAst(root, snapshot);
    const mainAst = ast.files.find((file) => file.path === "src/main.py");
    const utilAst = ast.files.find((file) => file.path === "app/utils.py");
    assert.ok(mainAst);
    assert.ok(utilAst);
    assert.ok(mainAst.imports.some((item) =>
      item.specifier === "app.utils" && item.bindings?.some((binding) =>
        binding.kind === "named" && binding.importedName === "normalize" && binding.localName === "clean")));
    assert.ok(mainAst.imports.some((item) =>
      item.specifier === "app.utils" && item.bindings?.some((binding) =>
        binding.kind === "namespace" && binding.localName === "util")));
    assert.ok(mainAst.imports.some((item) =>
      item.specifier === "app.utils" && item.bindings?.some((binding) => binding.kind === "star")));
    assert.deepEqual(utilAst.exports?.map((item) => item.exportedName), ["normalize"]);

    const graph = buildEntityGraph(snapshot, ast);
    const run = graph.entities.find((entity) =>
      entity.type === "symbol" && entity.name === "run" && entity.source?.path === "src/main.py");
    const normalize = graph.entities.find((entity) =>
      entity.type === "symbol" && entity.name === "normalize" && entity.source?.path === "app/utils.py");
    const privateHelper = graph.entities.find((entity) =>
      entity.type === "symbol" && entity.name === "_private_helper" && entity.source?.path === "app/utils.py");
    assert.ok(run && normalize && privateHelper);

    const calls = graph.relations.filter((relation) => relation.type === "calls" && relation.source === run.id);
    const resolvedNormalizeCalls = calls.filter((relation) => relation.target === normalize.id);
    assert.equal(resolvedNormalizeCalls.length, 3);
    assert.ok(resolvedNormalizeCalls.every((relation) =>
      relation.evidence.resolution === "resolved" &&
      relation.evidence.resolver?.id === "module-export-call-resolver" &&
      relation.confidence === "high"));

    const privateCall = calls.find((relation) => relation.target === privateHelper.id);
    assert.ok(privateCall);
    assert.equal(privateCall.evidence.resolution, "resolved");
    assert.equal(privateCall.target, privateHelper.id);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("Python 包相对导入按点数解析，并拒绝没有包上下文的导入", async () => {
  const root = await mkdtemp(join(tmpdir(), "legacy-python-relative-imports-"));
  try {
    await mkdir(join(root, "pkg", "sub"), { recursive: true });
    await mkdir(join(root, "loose"), { recursive: true });
    await writeFile(join(root, "pkg", "__init__.py"), "");
    await writeFile(join(root, "pkg", "sub", "__init__.py"), "");
    await writeFile(join(root, "pkg", "sub", "utils.py"), [
      "def normalize(value):",
      "    return value.strip()",
      "",
    ].join("\n"));
    await writeFile(join(root, "pkg", "common.py"), [
      "def shared(value):",
      "    return value",
      "",
    ].join("\n"));
    await writeFile(join(root, "pkg", "sub", "main.py"), [
      "from .utils import normalize as clean",
      "from ..common import shared as pass_through",
      "",
      "def run(value):",
      "    clean(value)",
      "    pass_through(value)",
      "",
    ].join("\n"));
    await writeFile(join(root, "loose", "utils.py"), [
      "def helper(value):",
      "    return value",
      "",
    ].join("\n"));
    await writeFile(join(root, "loose", "main.py"), [
      "from .utils import helper",
      "",
      "def run_loose(value):",
      "    helper(value)",
      "",
    ].join("\n"));

    const snapshot = await scanRepository(root);
    const ast = await analyzeRepositoryAst(root, snapshot);
    const mainAst = ast.files.find((file) => file.path === "pkg/sub/main.py");
    assert.ok(mainAst);
    assert.ok(mainAst.imports.some((item) => item.specifier === ".utils" &&
      item.bindings?.some((binding) => binding.localName === "clean" && binding.importedName === "normalize")));
    assert.ok(mainAst.imports.some((item) => item.specifier === "..common" &&
      item.bindings?.some((binding) => binding.localName === "pass_through" && binding.importedName === "shared")));

    const graph = buildEntityGraph(snapshot, ast);
    const run = graph.entities.find((entity) =>
      entity.type === "symbol" && entity.name === "run" && entity.source?.path === "pkg/sub/main.py");
    const normalize = graph.entities.find((entity) =>
      entity.type === "symbol" && entity.name === "normalize" && entity.source?.path === "pkg/sub/utils.py");
    const shared = graph.entities.find((entity) =>
      entity.type === "symbol" && entity.name === "shared" && entity.source?.path === "pkg/common.py");
    assert.ok(run && normalize && shared);

    const resolvedCalls = graph.relations.filter((relation) =>
      relation.type === "calls" && relation.source === run.id && relation.evidence.resolution === "resolved");
    assert.deepEqual(new Set(resolvedCalls.map((relation) => relation.target)), new Set([normalize.id, shared.id]));
    assert.ok(resolvedCalls.every((relation) => relation.evidence.resolver?.id === "module-export-call-resolver"));

    const looseImport = graph.relations.find((relation) =>
      relation.type === "depends_on" && relation.evidence.path === "loose/main.py");
    assert.ok(looseImport);
    assert.equal(looseImport.evidence.resolution, "unresolved");
    const looseRun = graph.entities.find((entity) =>
      entity.type === "symbol" && entity.name === "run_loose" && entity.source?.path === "loose/main.py");
    assert.ok(looseRun);
    assert.equal(graph.relations.some((relation) =>
      relation.type === "calls" && relation.source === looseRun.id && relation.evidence.resolution === "resolved"), false);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});


test("Python 顶层 from-import 形成模块再导出链并遵守 __all__", async () => {
  const root = await mkdtemp(join(tmpdir(), "legacy-python-package-reexports-"));
  try {
    await mkdir(join(root, "app"), { recursive: true });
    await mkdir(join(root, "src"), { recursive: true });
    await writeFile(join(root, "app", "__init__.py"), [
      "from .utils import normalize as clean",
      "from .helpers import format_value",
      "__all__ = ['clean', 'format_value']",
      "",
    ].join("\n"));
    await writeFile(join(root, "app", "utils.py"), [
      "def normalize(value):",
      "    return value.strip()",
      "",
      "def _private_helper(value):",
      "    return value",
      "",
    ].join("\n"));
    await writeFile(join(root, "app", "helpers.py"), [
      "def format_value(value):",
      "    return str(value)",
      "",
    ].join("\n"));
    await writeFile(join(root, "src", "main.py"), [
      "from app import clean as sanitize",
      "import app as package",
      "from app import *",
      "",
      "def run(value):",
      "    sanitize(value)",
      "    package.clean(value)",
      "    clean(value)",
      "    format_value(value)",
      "    _private_helper(value)",
      "",
    ].join("\n"));

    const snapshot = await scanRepository(root);
    const ast = await analyzeRepositoryAst(root, snapshot);
    const packageAst = ast.files.find((file) => file.path === "app/__init__.py");
    assert.ok(packageAst);
    assert.deepEqual(packageAst.exports?.map((item) => item.exportedName), ["clean", "format_value"]);
    assert.ok(packageAst.imports.every((item) => item.moduleLevel === true));

    const graph = buildEntityGraph(snapshot, ast);
    const run = graph.entities.find((entity) =>
      entity.type === "symbol" && entity.name === "run" && entity.source?.path === "src/main.py");
    const normalize = graph.entities.find((entity) =>
      entity.type === "symbol" && entity.name === "normalize" && entity.source?.path === "app/utils.py");
    const format = graph.entities.find((entity) =>
      entity.type === "symbol" && entity.name === "format_value" && entity.source?.path === "app/helpers.py");
    assert.ok(run && normalize && format);

    const packageFile = graph.entities.find((entity) =>
      entity.type === "file" && entity.name === "app/__init__.py");
    assert.ok(packageFile);
    const packageReExports = graph.relations.filter((relation) =>
      relation.type === "imports" && relation.source === packageFile.id);
    assert.equal(packageReExports.length, 2);
    assert.ok(packageReExports.every((relation) => relation.evidence.moduleKind === "re-export"));
    assert.ok(packageReExports.every((relation) =>
      relation.evidence.moduleBindings?.every((binding) => binding.exportedName === binding.localName)));

    const calls = graph.relations.filter((relation) => relation.type === "calls" && relation.source === run.id);
    const resolved = calls.filter((relation) => relation.evidence.resolution === "resolved");
    assert.deepEqual(new Set(resolved.map((relation) => relation.target)), new Set([normalize.id, format.id]));
    assert.equal(resolved.length, 4);
    assert.ok(resolved.every((relation) => relation.evidence.resolver?.id === "module-export-call-resolver"));
    assert.equal(calls.some((relation) => relation.evidence.resolution === "resolved" &&
      relation.target === graph.entities.find((entity) =>
        entity.type === "symbol" && entity.name === "_private_helper")?.id), false);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});


test("模块级 star-import 再导出遵守导出策略并阻断循环", async () => {
  const root = await mkdtemp(join(tmpdir(), "legacy-star-reexports-"));
  try {
    await mkdir(join(root, "pkg"), { recursive: true });
    await mkdir(join(root, "src"), { recursive: true });
    await writeFile(join(root, "pkg", "__init__.py"), "");
    await writeFile(join(root, "pkg", "base.py"), [
      "__all__ = ['visible']",
      "def visible(value):",
      "    return value",
      "def _hidden(value):",
      "    return value",
      "",
    ].join("\n"));
    await writeFile(join(root, "pkg", "api.py"), [
      "from .base import *",
      "",
    ].join("\n"));
    await writeFile(join(root, "pkg", "cycle_a.py"), [
      "from .cycle_b import *",
      "",
    ].join("\n"));
    await writeFile(join(root, "pkg", "cycle_b.py"), [
      "from .cycle_a import *",
      "",
    ].join("\n"));
    await writeFile(join(root, "src", "main.py"), [
      "from pkg.api import *",
      "from pkg.cycle_a import *",
      "",
      "def run(value):",
      "    visible(value)",
      "    _hidden(value)",
      "    never_defined(value)",
      "",
    ].join("\n"));

    const snapshot = await scanRepository(root);
    const ast = await analyzeRepositoryAst(root, snapshot);
    const api = ast.files.find((file) => file.path === "pkg/api.py");
    assert.ok(api);
    assert.equal(api.imports[0]?.kind, "re-export");
    assert.equal(api.imports[0]?.bindings?.[0]?.kind, "star");
    assert.equal(api.moduleExportPolicy, "public");

    const graph = buildEntityGraph(snapshot, ast);
    const run = graph.entities.find((entity) =>
      entity.type === "symbol" && entity.name === "run" && entity.source?.path === "src/main.py");
    const visible = graph.entities.find((entity) =>
      entity.type === "symbol" && entity.name === "visible" && entity.source?.path === "pkg/base.py");
    assert.ok(run && visible);
    const calls = graph.relations.filter((relation) => relation.type === "calls" && relation.source === run.id);
    assert.ok(calls.some((relation) => relation.target === visible.id && relation.evidence.resolution === "resolved"));
    assert.equal(calls.some((relation) => relation.evidence.resolution === "resolved" &&
      relation.target === graph.entities.find((entity) =>
        entity.type === "symbol" && entity.name === "_hidden")?.id), false);
    assert.ok(calls.some((relation) => relation.evidence.resolution === "unresolved" &&
      relation.evidence.detail?.includes("not found") === true ||
      relation.evidence.resolution === "unresolved"));
    const cycleCall = calls.find((relation) => relation.evidence.path === "src/main.py" &&
      relation.evidence.resolution === "unresolved" && relation.evidence.detail?.includes("cycle"));
    assert.equal(cycleCall, undefined);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("Python 子模块导入支持 dotted import、别名 from-list 与相对 from-list", async () => {
  const root = await mkdtemp(join(tmpdir(), "legacy-python-submodule-imports-"));
  try {
    await mkdir(join(root, "pkg", "nested"), { recursive: true });
    await mkdir(join(root, "src"), { recursive: true });
    await writeFile(join(root, "pkg", "__init__.py"), "");
    await writeFile(join(root, "pkg", "sub.py"), [
      "def execute(value):",
      "    return value",
      "",
    ].join("\n"));
    await writeFile(join(root, "pkg", "nested", "__init__.py"), "");
    await writeFile(join(root, "pkg", "nested", "worker.py"), [
      "def execute_nested(value):",
      "    return value",
      "",
    ].join("\n"));
    await writeFile(join(root, "src", "__init__.py"), "");
    await writeFile(join(root, "src", "sibling.py"), [
      "def execute_sibling(value):",
      "    return value",
      "",
    ].join("\n"));
    await writeFile(join(root, "src", "main.py"), [
      "import pkg.sub",
      "import pkg.nested.worker as worker",
      "from pkg import sub as short_sub",
      "from . import sibling",
      "",
      "def run(value):",
      "    pkg.sub.execute(value)",
      "    worker.execute_nested(value)",
      "    short_sub.execute(value)",
      "    sibling.execute_sibling(value)",
      "",
    ].join("\n"));

    const snapshot = await scanRepository(root);
    const ast = await analyzeRepositoryAst(root, snapshot);
    const mainAst = ast.files.find((file) => file.path === "src/main.py");
    assert.ok(mainAst);
    assert.ok(mainAst.imports.some((item) => item.specifier === "pkg.sub" &&
      item.bindings?.some((binding) => binding.kind === "namespace" &&
        binding.localName === "pkg" && binding.memberPath?.[0] === "sub")));
    assert.ok(mainAst.imports.some((item) => item.specifier === "pkg" &&
      item.moduleCandidates?.some((candidate) => candidate.specifier === "pkg.sub")));
    assert.ok(mainAst.calls.some((call) => call.callee === "pkg.sub.execute"));
    assert.ok(mainAst.calls.some((call) => call.callee === "worker.execute_nested"));
    assert.ok(mainAst.calls.some((call) => call.callee === "short_sub.execute"));
    assert.ok(mainAst.calls.some((call) => call.callee === "sibling.execute_sibling"));

    const graph = buildEntityGraph(snapshot, ast);
    const run = graph.entities.find((entity) =>
      entity.type === "symbol" && entity.name === "run" && entity.source?.path === "src/main.py");
    const targets = [
      graph.entities.find((entity) => entity.type === "symbol" && entity.name === "execute" &&
        entity.source?.path === "pkg/sub.py"),
      graph.entities.find((entity) => entity.type === "symbol" && entity.name === "execute_nested" &&
        entity.source?.path === "pkg/nested/worker.py"),
      graph.entities.find((entity) => entity.type === "symbol" && entity.name === "execute_sibling" &&
        entity.source?.path === "src/sibling.py"),
    ];
    assert.ok(run && targets.every(Boolean));
    const calls = graph.relations.filter((relation) => relation.type === "calls" && relation.source === run.id);
    for (const target of targets) {
      assert.ok(calls.some((relation) => relation.target === target!.id && relation.evidence.resolution === "resolved"),
        "未解析子模块目标：" + target!.source?.path +
        "；调用：" + calls.map((relation) =>
          (graph.entities.find((entity) => entity.id === relation.target)?.name ?? relation.target) +
          " => " + (relation.evidence.detail ?? "")).join(" | ") +
        "；导入：" + graph.relations.filter((relation) => relation.type === "imports" &&
          graph.entities.find((entity) => entity.id === relation.source)?.source?.path === "src/main.py")
          .map((relation) => (graph.entities.find((entity) => entity.id === relation.target)?.name ?? relation.target) +
            " => " + JSON.stringify(relation.evidence.moduleBindings)).join(" | "));
    }
    assert.ok(graph.relations.some((relation) => relation.type === "imports" &&
      relation.evidence.resolver?.id === "package-submodule-resolver" &&
      relation.confidence === "medium"));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

