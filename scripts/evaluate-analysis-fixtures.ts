import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { analyzeDynamicRelations } from "../src/discovery/dynamic-resolution.js";
import { evaluateRelationQuality } from "../src/evaluation/quality-metrics.js";
import type { AstFileResult } from "../src/discovery/ast.js";

const fixtures = join(import.meta.dirname, "..", "test", "fixtures", "p0-p1");
const startedAt = process.hrtime.bigint();
const before = process.memoryUsage().rss;
const cpp = await readFile(join(fixtures, "dynamic-resolution.cpp"), "utf8");
const ts = await readFile(join(fixtures, "callbacks.ts"), "utf8");

const cppAst: AstFileResult = {
  path: "dynamic-resolution.cpp", parser: "tree-sitter", language: "cpp", status: "parsed",
  symbols: [
    { name: "persist", kind: "function", qualifiedName: "persist", startLine: 1, endLine: 1 },
    { name: "dispatch", kind: "function", qualifiedName: "dispatch", startLine: 2, endLine: 5 },
  ],
  imports: [], calls: [], diagnostics: [],
};
const tsAst: AstFileResult = {
  path: "callbacks.ts", parser: "tree-sitter", language: "typescript", status: "parsed",
  symbols: [
    { name: "onSaved", kind: "function", qualifiedName: "onSaved", startLine: 1, endLine: 1 },
    { name: "bind", kind: "function", qualifiedName: "bind", startLine: 2, endLine: 4 },
  ],
  imports: [], calls: [], diagnostics: [],
};
const cppResult = analyzeDynamicRelations(cppAst.path, cpp, cppAst);
const tsResult = analyzeDynamicRelations(tsAst.path, ts, tsAst);
const predicted = [...cppResult.relations, ...tsResult.relations].map((item) => ({
  source: item.caller?.qualifiedName ?? item.path,
  target: item.target.qualifiedName,
  type: item.relation,
}));
const expected = [
  { source: "dispatch", target: "persist", type: "calls" },
  { source: "bind", target: "onSaved", type: "invokes" },
];
const metrics = evaluateRelationQuality(expected, predicted);
const elapsedMs = Number(process.hrtime.bigint() - startedAt) / 1_000_000;
const rssDeltaBytes = process.memoryUsage().rss - before;
process.stdout.write(JSON.stringify({
  schemaVersion: 1,
  fixture: "test/fixtures/p0-p1",
  metrics,
  unresolved: [...cppResult.unresolved, ...tsResult.unresolved].length,
  elapsedMs,
  rssDeltaBytes,
}, null, 2) + "\n");
