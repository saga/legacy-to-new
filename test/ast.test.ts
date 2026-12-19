import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { analyzeRepositoryAst } from "../src/discovery/ast.js";
import { buildEntityGraph } from "../src/discovery/entity-graph.js";
import { scanRepository } from "../src/discovery/scanner.js";

test("AST analysis runs locally before LLM and builds a provenance-backed entity graph", async () => {
  const root = await mkdtemp(join(tmpdir(), "legacy-ast-"));
  try {
    await mkdir(join(root, "src"), { recursive: true });
    await writeFile(join(root, "src", "util.ts"), "export function normalize(input: string) { return input.trim(); }\n");
    await writeFile(join(root, "src", "main.ts"), [
      'import { normalize } from "./util";',
      "export class Application {",
      "  start(value: string) { return normalize(value); }",
      "}",
      "",
    ].join("\n"));
    await writeFile(join(root, "worker.py"), [
      "def run_job(value):",
      "    return str(value)",
      "",
    ].join("\n"));

    const snapshot = await scanRepository(root);
    const ast = await analyzeRepositoryAst(root, snapshot);
    assert.equal(ast.candidateFiles, 3);
    assert.equal(ast.analyzedFiles, 3);
    assert.equal(ast.files.find((file) => file.path === "src/main.ts")?.status, "parsed");
    assert.ok(ast.files.find((file) => file.path === "src/main.ts")?.symbols.some((symbol) => symbol.name === "Application"));
    assert.ok(ast.files.find((file) => file.path === "src/main.ts")?.imports.some((item) => item.specifier === "./util"));
    const python = ast.files.find((file) => file.path === "worker.py");
    assert.ok(python);
    assert.ok(python.status === "parsed" || python.status === "parser_error");

    const graph = buildEntityGraph(snapshot, ast);
    assert.ok(graph.entities.some((entity) => entity.type === "symbol" && entity.name === "Application"));
    assert.ok(graph.relations.some((relation) => relation.type === "contains"));
    assert.ok(graph.relations.some((relation) => relation.type === "imports"));
    const appEntity = graph.entities.find((entity) => entity.name === "Application");
    assert.ok(appEntity?.source?.path === "src/main.ts");
    assert.ok(graph.aliasIndex.Application?.includes(appEntity.id));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("AST parser records syntax errors instead of silently treating them as valid", async () => {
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
